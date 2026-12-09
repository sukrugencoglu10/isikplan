/**
 * Gün ışığı motoru.
 *
 * Işın izleyici 2.5B'dir: duvarlar (iki yüzü ayrı ayrı sınanan dikey düzlemler),
 * tavanlar (yatay dikdörtgenler) ve içlerindeki saydam/boş açıklıklar.
 *
 *  - Gök bileşeni: çalışma düzleminden (0.75 m) kosinüs ağırlıklı yarı küre örneklemesi,
 *    CIE kapalı gök parlaklık dağılımı → gün ışığı faktörü (DF).
 *  - İç yansıma: BRE bölünmüş akı formülü.
 *  - Doğrudan güneş: döşeme düzleminden güneşe ışın (3B'deki ışık lekeleriyle örtüşür).
 *
 * Sonuçlar ön tasarım içindir; resmi aydınlatma hesabı yerine geçmez.
 */
import { isOutdoor, isGlazed } from '../core/model.js';
import { sunPosition, sunVector, skyIlluminance } from './solar.js';

export const CELL = 0.25;
export const DAY_START = 5, DAY_END = 21, DAY_STEP = 0.5;
const GLASS = 0.7;
const WORK_H = 0.75, FLOOR_H = 0.02;
const RINGS = 9, SECTORS = 22;

export const LEVELS = [
  { id: 'low',  label: 'Düşük',  min: 0 },
  { id: 'mid',  label: 'Orta',   min: 120 },
  { id: 'high', label: 'Yüksek', min: 300 },
];
export const levelOf = (lux) => (lux >= LEVELS[2].min ? LEVELS[2] : lux >= LEVELS[1].min ? LEVELS[1] : LEVELS[0]);

/** Işın izleme için düzleştirilmiş engeller. */
export function buildOccluders(plan, derived, doorsOpen = false) {
  const planes = [];
  for (const w of derived.walls) {
    if (w.kind === 'railing') continue;
    const holes = [];
    for (const p of derived.openings) {
      if (p.orient !== w.orient || Math.abs(p.c - w.c) > 0.006 || p.t1 <= w.a || p.t0 >= w.b) continue;
      const { o } = p;
      const trans = isGlazed(o) ? GLASS : o.kind === 'passage' || doorsOpen ? 1 : 0;
      if (trans) holes.push({ t0: p.t0, t1: p.t1, z0: o.sill, z1: o.sill + o.height, trans: Math.sqrt(trans) });
    }
    for (const s of [-1, 1]) planes.push({ h: w.orient === 'h', c: w.c + (s * w.t) / 2, a: w.a - w.ea, b: w.b + w.eb, top: w.h + 0.2, holes });
  }
  const ceilings = plan.rooms.filter((r) => !isOutdoor(r)).map((r) => ({ x0: r.x, x1: r.x + r.w, y0: r.y, y1: r.y + r.d, h: r.h }));
  return { planes, ceilings };
}

/** (x,y,z) noktasından (dx,dy yatay; dz yukarı) yönüne geçirgenlik: 0 = engelli. */
export function trace(occ, x, y, z, dx, dy, dz) {
  for (const c of occ.ceilings) {
    if (z >= c.h) continue;
    const s = (c.h - z) / dz;
    const px = x + dx * s, py = y + dy * s;
    if (px > c.x0 && px < c.x1 && py > c.y0 && py < c.y1) return 0;
  }
  let trans = 1;
  for (const p of occ.planes) {
    const dn = p.h ? dy : dx;
    if (dn > -1e-9 && dn < 1e-9) continue;
    const s = (p.c - (p.h ? y : x)) / dn;
    if (s <= 1e-6) continue;
    const t = p.h ? x + dx * s : y + dy * s;
    if (t < p.a || t > p.b) continue;
    const hz = z + dz * s;
    if (hz > p.top) continue;
    let ok = 0;
    for (const o of p.holes) if (t > o.t0 && t < o.t1 && hz > o.z0 && hz < o.z1) { ok = o.trans; break; }
    if (!ok) return 0;
    trans *= ok;
  }
  return trans;
}

/** Plan değişince bir kez: oda ızgaraları ve gün ışığı faktörü. */
export function analyzePlan(plan, derived, doorsOpen = false) {
  const occ = buildOccluders(plan, derived, doorsOpen);
  const rays = hemisphere();
  const rooms = plan.rooms.map((room) => {
    const nx = Math.max(2, Math.round(room.w / CELL)), ny = Math.max(2, Math.round(room.d / CELL));
    const grid = { room, nx, ny, cw: room.w / nx, ch: room.d / ny, df: new Float32Array(nx * ny), outdoor: isOutdoor(room) };
    const irc = grid.outdoor ? 0 : internalReflection(room, derived);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const [x, y] = cellPoint(grid, i, j);
      const rot = (((i * 7 + j * 13) % 16) / 16) * ((2 * Math.PI) / SECTORS);
      const cr = Math.cos(rot), sr = Math.sin(rot);
      let sum = 0;
      for (const r of rays.dirs) {
        const v = trace(occ, x, y, WORK_H, r.x * cr - r.y * sr, r.x * sr + r.y * cr, r.z);
        if (v) sum += v * r.w;
      }
      grid.df[j * nx + i] = sum / rays.total + irc;
    }
    if (!grid.outdoor) smooth(grid);
    grid.glazing = derived.openings.filter((p) => isGlazed(p.o) && p.fits && p.wall.kind === 'exterior' && (p.neg === room.id || p.pos === room.id));
    grid.avgDf = mean(grid.df);
    return grid;
  });
  return { occ, rooms, byId: new Map(rooms.map((g) => [g.room.id, g])) };
}

/** Hücre merkezi; duvar kalınlığının içinde kalmaması için kenarlarda içeri alınır. */
export function cellPoint(g, i, j) {
  const m = 0.14, { room } = g;
  const x = Math.min(room.x + room.w - m, Math.max(room.x + m, room.x + (i + 0.5) * g.cw));
  const y = Math.min(room.y + room.d - m, Math.max(room.y + m, room.y + (j + 0.5) * g.ch));
  return [x, y];
}

function hemisphere() {
  const dirs = [];
  let total = 0;
  for (let i = 0; i < RINGS; i++) {
    const u = (i + 0.5) / RINGS;                       // sin²θ → kosinüs ağırlıklı
    const r = Math.sqrt(u), z = Math.sqrt(1 - u);
    for (let k = 0; k < SECTORS; k++) {
      const a = ((k + (i % 2) * 0.5) / SECTORS) * 2 * Math.PI;
      const w = (1 + 2 * z) / 3;
      dirs.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, z, w });
      total += w;
    }
  }
  return { dirs, total };
}

function internalReflection(room, derived) {
  let W = 0;
  for (const p of derived.openings) {
    if (!p.fits || (p.neg !== room.id && p.pos !== room.id)) continue;
    const a = p.o.width * p.o.height;
    if (isGlazed(p.o) && p.wall.kind === 'exterior') W += a * 0.85;
    else if (p.o.kind === 'passage') W += a * 0.06;     // komşu hacimden ödünç ışık
  }
  const A = 2 * room.w * room.d + 2 * (room.w + room.d) * room.h;
  const R = 0.5;
  return ((0.85 * W) / (A * (1 - R))) * (39 * 0.3 + 5 * 0.6) / 100;
}

function smooth(g) {
  const { nx, ny, df } = g, src = df.slice();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let s = 0, n = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const p = i + a, q = j + b;
      if (p < 0 || q < 0 || p >= nx || q >= ny) continue;
      const w = a === 0 && b === 0 ? 4 : a === 0 || b === 0 ? 2 : 1;
      s += src[q * nx + p] * w; n += w;
    }
    df[j * nx + i] = s / n;
  }
}

/** Belirli bir an için hücre bazlı lux ve güneş maskesi. sub: hücre kenarı başına güneş örneği. */
export function evaluateMoment(analysis, sun, hour, sub = 1) {
  const pos = sunPosition(sun, hour);
  const v = sunVector(pos, sun.bearing);
  const sky = skyIlluminance(pos.altitude, sun.sky);
  const sinA = Math.max(0, Math.sin((pos.altitude * Math.PI) / 180));
  const beam = sky.direct * sinA;
  const rooms = new Map();
  for (const g of analysis.rooms) {
    const n = g.nx * g.ny;
    const lux = new Float32Array(n), lit = new Float32Array(n);
    let litSum = 0;
    if (pos.altitude > 0.5) {
      for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
        const [x, y] = cellPoint(g, i, j);
        let t = 0;
        for (let b = 0; b < sub; b++) for (let a = 0; a < sub; a++) {
          t += trace(analysis.occ, x + ((a + 0.5) / sub - 0.5) * g.cw, y + ((b + 0.5) / sub - 0.5) * g.ch, FLOOR_H, v[0], v[2], v[1]);
        }
        t /= sub * sub;
        lit[j * g.nx + i] = t; litSum += t;
      }
    }
    const bounce = g.outdoor ? 0 : (litSum / n) * beam * 0.13;
    for (let k = 0; k < n; k++) lux[k] = g.df[k] * sky.diffuse + lit[k] * beam + bounce;
    rooms.set(g.room.id, { lux, lit, litFrac: lit.reduce((s, q) => s + (q > 0 ? 1 : 0), 0) / n, typical: median(lux), entering: sunEnters(analysis.occ, g, v, pos.altitude, sky.direct) });
  }
  return { pos, vec: v, sky, rooms };
}

/** Odanın camlarından en az birine engelsiz güneş vuruyor mu? */
function sunEnters(occ, g, v, altitude, direct) {
  if (altitude <= 1 || direct < 1000) return false;
  if (g.outdoor) {
    const r = g.room;
    return [0.2, 0.5, 0.8].some((a) => [0.2, 0.5, 0.8].some((b) => trace(occ, r.x + r.w * a, r.y + r.d * b, 0.3, v[0], v[2], v[1]) > 0));
  }
  for (const p of g.glazing) {
    const out = p.pos === g.room.id ? -1 : 1;
    const facing = (p.orient === 'h' ? v[2] : v[0]) * out;
    if (facing < 0.08) continue;                       // sıyırma açısında duvar kalınlığı keser
    const s = p.c + out * (p.t / 2 + 0.02);
    for (const f of [0.2, 0.5, 0.8]) {
      const t = p.t0 + p.o.width * f, z = p.o.sill + p.o.height * 0.6;
      if (trace(occ, p.orient === 'h' ? t : s, p.orient === 'h' ? s : t, z, v[0], v[2], v[1]) > 0) return true;
    }
  }
  return false;
}

/** Gün boyu seri: oda başına saatlik tipik lux, güneşlenme süresi, düzey. */
export function evaluateDay(analysis, sun) {
  const steps = [];
  for (let h = DAY_START; h < DAY_END; h += DAY_STEP) steps.push(h + DAY_STEP / 2);
  const acc = new Map(analysis.rooms.map((g) => [g.room.id, { lux: [], entering: [], sunCells: new Float32Array(g.nx * g.ny) }]));
  for (const h of steps) {
    const m = evaluateMoment(analysis, sun, h);
    for (const g of analysis.rooms) {
      const a = acc.get(g.room.id), r = m.rooms.get(g.room.id);
      a.lux.push(r.typical); a.entering.push(r.entering);
      if (m.sky.direct > 1000) for (let k = 0; k < r.lit.length; k++) if (r.lit[k] > 0) a.sunCells[k] += DAY_STEP;
    }
  }
  for (const [, a] of acc) {
    // Kullanım saatleri (08–18) ortalaması
    const day = a.lux.filter((_, i) => steps[i] > 8 && steps[i] < 18);
    a.mean = mean(day);
    a.sunHours = a.entering.filter(Boolean).length * DAY_STEP;
    a.level = levelOf(a.mean);
  }
  return { steps, rooms: acc };
}

const mean = (a) => { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; };
function median(a) { const s = Float32Array.from(a).sort(); return s.length ? s[s.length >> 1] : 0; }
