/**
 * Plandan 3B geometri üretir.
 *
 *  visible : ekranda görünen opak ağ (kesit yüksekliğine göre kırpılmış, tavan isteğe bağlı)
 *  glass   : saydam yüzeyler
 *  shadow  : gölge haritası için TAM bina (tavan dahil) — kesit alınsa bile güneş doğru girer
 *  leaves  : menteşesinden dönen kapı kanatları
 *  solids  : yürüme modunda çarpışma için 2D dikdörtgenler
 *
 * Köşe düzeni: konum(3) normal(3) renk(3) malzeme(1)
 */
import { typeOf, isOutdoor, isGlazed, hasSwing, RAIL_H } from '../core/model.js';

export const STRIDE = 10;
export const MAT = { plain: 0, wood: 1, tile: 2, plaster: 3, facade: 4, ground: 5, cut: 6, stone: 7, doorWood: 8, wetWall: 9, ceiling: 10, deck: 11, emissive: 12 };
export const GROUND_Y = -0.15;
const SLAB = 0.2;

const COL = {
  wood: [0.66, 0.47, 0.30], tile: [0.80, 0.82, 0.81], stone: [0.70, 0.68, 0.64], deck: [0.55, 0.45, 0.34],
  plaster: [0.90, 0.885, 0.85], wet: [0.80, 0.87, 0.87], facade: [0.86, 0.84, 0.79], plinth: [0.52, 0.53, 0.52],
  cut: [0.115, 0.165, 0.2], frame: [0.93, 0.93, 0.92], frameDark: [0.22, 0.26, 0.28], door: [0.72, 0.55, 0.38], entry: [0.28, 0.33, 0.34],
  metal: [0.62, 0.62, 0.6], ceiling: [0.94, 0.94, 0.92], ground: [0.50, 0.55, 0.47], roof: [0.60, 0.59, 0.56],
};

export class Mesh {
  constructor() { this.v = []; }
  quad(a, b, c, d, n, col, mat) {
    for (const p of [a, b, c, a, c, d]) this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], mat);
  }
  /** faces: { px,nx,py,ny,pz,nz } yüz başına [renk, malzeme]; null = yüz yok */
  box(x0, y0, z0, x1, y1, z1, faces) {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4 || z1 - z0 < 1e-4) return;
    const f = Array.isArray(faces) ? { px: faces, nx: faces, py: faces, ny: faces, pz: faces, nz: faces } : faces;
    if (f.px) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], ...f.px);
    if (f.nx) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], ...f.nx);
    if (f.py) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], ...f.py);
    if (f.ny) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], ...f.ny);
    if (f.pz) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], ...f.pz);
    if (f.nz) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], ...f.nz);
  }
  /** Duvar yerel kutusu: t duvar boyunca, n duvara dik (c etrafında). neg/pos yan yüzler. */
  wallBox(orient, c, t0, t1, n0, n1, y0, y1, { neg, pos, top, bottom, end, endA = end, endB = end }) {
    if (orient === 'h') this.box(t0, y0, c + n0, t1, y1, c + n1, { nz: neg, pz: pos, py: top, ny: bottom, nx: endA, px: endB });
    else this.box(c + n0, y0, t0, c + n1, y1, t1, { nx: neg, px: pos, py: top, ny: bottom, nz: endA, pz: endB });
  }
  data() { return new Float32Array(this.v); }
}

const floorOf = (room) => ({ wood: [COL.wood, MAT.wood], tile: [COL.tile, MAT.tile], stone: [COL.stone, MAT.stone], deck: [COL.deck, MAT.deck] }[typeOf(room).floor]);
function wallFace(room) {
  if (!room || isOutdoor(room)) return [COL.facade, MAT.facade];
  const g = typeOf(room).group;
  return g === 'wet' || g === 'ensuite' ? [COL.wet, MAT.wetWall] : [COL.plaster, MAT.plaster];
}

export function buildScene(plan, derived, { cut = Infinity, ceiling = false } = {}) {
  const visible = new Mesh(), glass = new Mesh(), shadow = new Mesh();
  const leaves = [], solids = [];
  const maxH = plan.rooms.reduce((m, r) => (isOutdoor(r) ? m : Math.max(m, r.h)), 2.4);
  const sectioned = cut < maxH - 0.01;

  for (const r of plan.rooms) {
    const side = [COL.plinth, MAT.facade], x1 = r.x + r.w, z1 = r.y + r.d;
    visible.box(r.x, GROUND_Y, r.y, x1, 0, z1, { py: floorOf(r), nx: side, px: side, nz: side, pz: side });
    if (isOutdoor(r)) continue;
    shadow.box(r.x - 0.06, r.h, r.y - 0.06, x1 + 0.06, r.h + SLAB, z1 + 0.06, [COL.roof, 0]);
    if (ceiling) {
      const s = [COL.facade, MAT.facade];
      visible.box(r.x, r.h, r.y, x1, r.h + 0.02, z1, { ny: [COL.ceiling, MAT.ceiling] });
      visible.box(r.x - 0.06, r.h + 0.02, r.y - 0.06, x1 + 0.06, r.h + SLAB, z1 + 0.06, { py: [COL.roof, MAT.plain], nx: s, px: s, nz: s, pz: s });
    }
  }

  for (const w of derived.walls) {
    const ops = derived.openings
      .filter((p) => p.orient === w.orient && Math.abs(p.c - w.c) < 0.006 && p.t1 > w.a + 0.01 && p.t0 < w.b - 0.01)
      .sort((a, b) => a.t0 - b.t0);
    if (w.kind === 'railing') { railing(visible, glass, solids, w, ops); continue; }

    const neg = wallFace(derived.byId.get(w.neg)), pos = wallFace(derived.byId.get(w.pos));
    const reveal = [COL.frame, MAT.plain];
    const h = Math.min(w.h, cut), half = w.t / 2;
    const cap = w.kind === 'exterior' ? [COL.facade, MAT.facade] : reveal;
    const capTop = !ceiling ? [COL.cut, MAT.cut] : reveal;
    const piece = (t0, t1, y0, y1, blocks) => {
      if (t1 - t0 < 0.002) return;
      shadow.wallBox(w.orient, w.c, t0, t1, -half, half, y0, y1, { neg, pos, top: neg, bottom: neg, end: neg });
      if (blocks) solids.push(w.orient === 'h' ? [t0, w.c - half, t1, w.c + half] : [w.c - half, t0, w.c + half, t1]);
      const yt = Math.min(y1, h);
      if (yt > y0) visible.wallBox(w.orient, w.c, t0, t1, -half, half, y0, yt, { neg, pos, top: yt >= h - 1e-4 ? capTop : reveal, bottom: reveal, endA: t0 <= w.a ? cap : reveal, endB: t1 >= w.b ? cap : reveal });
    };
    let cur = w.a - w.ea;
    for (const p of ops) {
      const { o } = p, t0 = Math.max(p.t0, cur), t1 = Math.min(p.t1, w.b);
      if (t1 <= t0) continue;
      piece(cur, t0, GROUND_Y, w.h, true);
      const head = Math.min(o.sill + o.height, w.h - 0.02);
      if (o.sill > 0.01) piece(t0, t1, GROUND_Y, o.sill, true);
      else visible.wallBox(w.orient, w.c, t0, t1, -half, half, GROUND_Y, 0.002, { neg: [COL.plinth, MAT.facade], pos: [COL.plinth, MAT.facade], top: [COL.stone, MAT.stone] });
      piece(t0, t1, head, w.h, false);
      openingParts(p, w, t0, t1, head, h);
      cur = t1;
    }
    piece(cur, w.b + w.eb, GROUND_Y, w.h, true);
  }

  function openingParts(p, w, t0, t1, head, h) {
    const { o } = p, half = w.t / 2;
    if (o.kind === 'passage') return;
    const top = Math.min(head, h);
    const fcol = [o.kind === 'door' ? (o.entry ? COL.frameDark : COL.frame) : COL.frameDark, MAT.plain];
    const all = { neg: fcol, pos: fcol, top: !sectioned || head <= h ? fcol : [COL.cut, MAT.cut], bottom: fcol, end: fcol };
    const put = (a, b, n0, n1, y0, y1) => {
      shadow.wallBox(w.orient, w.c, a, b, n0, n1, y0, y1, all);
      if (Math.min(y1, h) > y0) visible.wallBox(w.orient, w.c, a, b, n0, n1, y0, Math.min(y1, h), all);
    };
    if (o.kind === 'window' || o.kind === 'glassDoor') {
      const f = 0.055, d = 0.035, y0 = o.sill;
      const fixed = !hasSwing(o);
      put(t0, t0 + f, -d, d, y0, head); put(t1 - f, t1, -d, d, y0, head);
      put(t0 + f, t1 - f, -d, d, head - f, head);
      if (o.sill > 0.01) {
        put(t0 + f, t1 - f, -d, d, y0, y0 + f);
        // Denizlik
        const outward = p.pos === o.roomId ? -1 : 1;
        const [n0, n1] = outward < 0 ? [-half - 0.04, -d] : [d, half + 0.04];
        if (h > y0 + 0.02) visible.wallBox(w.orient, w.c, t0, t1, n0, n1, y0, y0 + 0.02, { neg: [COL.stone, 0], pos: [COL.stone, 0], top: [COL.stone, 0], bottom: [COL.stone, 0], end: [COL.stone, 0] });
      }
      const bays = o.kind === 'glassDoor' && fixed ? 2 : fixed ? Math.max(1, Math.round((t1 - t0) / 0.95)) : 1;
      for (let i = 1; i < bays; i++) { const t = t0 + ((t1 - t0) * i) / bays; put(t - f / 2, t + f / 2, -d, d, y0, head - f); }
      if (fixed) {
        const gc = [[0.55, 0.7, 0.75], 0];
        // Sürme kapıda sabit cam yalnızca ilk yarıdadır; diğer yarı hareketli kanattır
        const tEnd = o.kind === 'glassDoor' ? (t0 + t1) / 2 : t1 - f;
        if (top > y0 + f) glass.wallBox(w.orient, w.c, t0 + f, tEnd, -0.004, 0.004, y0 + (o.sill > 0.01 ? f : 0.02), Math.min(top, head - f), { neg: gc, pos: gc });
        if (o.kind === 'glassDoor') solids.push(w.orient === 'h' ? [t0, w.c - d, tEnd, w.c + d] : [w.c - d, t0, w.c + d, tEnd]);
      }
    } else {
      const f = 0.05;
      put(t0, t0 + f, -half - 0.012, half + 0.012, 0, head); put(t1 - f, t1, -half - 0.012, half + 0.012, 0, head);
      put(t0 + f, t1 - f, -half - 0.012, half + 0.012, head - f, head);
    }
    if (hasSwing(o)) leaves.push(makeLeaf(p, t0, t1, head, Math.min(h, head)));
    else if (o.kind === 'glassDoor') leaves.push(makeSlider(p, t0, t1, head, Math.min(h, head)));
  }

  return { visible: visible.data(), glass: glass.data(), shadow: shadow.data(), leaves, solids, maxH };
}

/** Kanat, menteşe noktasında orijinli üretilir; açı uniform matrisle verilir. */
function makeLeaf(p, t0, t1, head, visTop) {
  const { o } = p, glazed = isGlazed(o), L = t1 - t0 - 0.11, th = 0.04, top = head - 0.055;
  const m = new Mesh(), g = new Mesh(), s = new Mesh();
  const col = glazed ? [COL.frameDark, 0] : o.entry ? [COL.entry, MAT.doorWood] : [COL.door, MAT.doorWood];
  const vt = Math.min(top, visTop);
  const part = (x0, y0, x1, y1, z = th) => {
    s.box(x0, y0, -z / 2, x1, y1, z / 2, col);
    if (Math.min(y1, vt) > y0) m.box(x0, y0, -z / 2, x1, Math.min(y1, vt), z / 2, col);
  };
  if (glazed) {
    part(0, 0.01, 0.08, top); part(L - 0.08, 0.01, L, top); part(0.08, 0.01, L - 0.08, 0.14); part(0.08, top - 0.08, L - 0.08, top);
    const gc = [[0.55, 0.7, 0.75], 0], gt = Math.min(top - 0.08, vt);
    if (gt > 0.14) g.box(0.08, 0.14, -0.004, L - 0.08, gt, 0.004, { pz: gc, nz: gc });
  } else part(0, 0.01, L, top);
  if (vt > 1.1) for (const z of [-1, 1]) {
    m.box(L - 0.16, 1.02, z * 0.045 - 0.01, L - 0.04, 1.045, z * 0.045 + 0.01, [COL.metal, 0]);
    m.box(L - 0.06, 1.02, Math.min(0, z * 0.05), L - 0.04, 1.045, Math.max(0, z * 0.05), [COL.metal, 0]);
  }
  // Kapalı konum: +x ekseni duvar boyunca. Açılma yönüne göre işaret belirlenir.
  const along = o.hinge === 0 ? 1 : -1;
  const ht = o.hinge === 0 ? t0 + 0.055 : t1 - 0.055;
  const dirClosed = p.orient === 'h' ? [along, 0] : [0, along];
  const dirOpen = p.orient === 'h' ? [0, p.swingDir] : [p.swingDir, 0];
  const a0 = Math.atan2(-dirClosed[1], dirClosed[0]);
  let d = Math.atan2(-dirOpen[1], dirOpen[0]) - a0;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  const off = p.swingDir * Math.max(0, p.t / 2 - 0.03);      // kanat, açıldığı yüze hizalı
  return {
    id: o.id, mesh: m.data(), glass: g.data(), shadow: s.data(), a0, sweep: d * 0.97, length: L,
    hx: p.orient === 'h' ? ht : p.c + off, hz: p.orient === 'h' ? p.c + off : ht, x: p.x, z: p.y,
  };
}

/** Sürme balkon kapısının hareketli kanadı: orijin açıklık ortasında, -x yönünde kayar. */
function makeSlider(p, t0, t1, head, visTop) {
  const L = (t1 - t0) / 2 - 0.055, top = head - 0.055, vt = Math.min(top, visTop), col = [COL.frameDark, 0];
  const m = new Mesh(), g = new Mesh(), s = new Mesh();
  const part = (x0, y0, x1, y1) => { s.box(x0, y0, 0.04, x1, y1, 0.08, col); if (Math.min(y1, vt) > y0) m.box(x0, y0, 0.04, x1, Math.min(y1, vt), 0.08, col); };
  part(0, 0.01, 0.06, top); part(L - 0.06, 0.01, L, top); part(0.06, 0.01, L - 0.06, 0.09); part(0.06, top - 0.06, L - 0.06, top);
  const gc = [[0.55, 0.7, 0.75], 0], gt = Math.min(top - 0.06, vt);
  if (gt > 0.1) g.box(0.06, 0.09, 0.056, L - 0.06, gt, 0.064, { pz: gc, nz: gc });
  const mid = (t0 + t1) / 2, a0 = p.orient === 'h' ? 0 : -Math.PI / 2;
  return { id: p.o.id, sliding: true, mesh: m.data(), glass: g.data(), shadow: s.data(), a0, slide: L * 0.94, length: L, axis: p.orient === 'h' ? [1, 0] : [0, 1], hx: p.orient === 'h' ? mid : p.c, hz: p.orient === 'h' ? p.c : mid, x: p.x, z: p.y };
}

/** Yürürken geçilecek nokta: sürme kapıda hareketli kanadın ortası. */
export function passPoint(p) {
  const t = p.o.kind === 'glassDoor' && !hasSwing(p.o) ? p.mid + p.o.width / 4 : p.mid;
  return p.orient === 'h' ? [t, p.c] : [p.c, t];
}

function railing(visible, glass, solids, w, ops) {
  const metal = [COL.frameDark, 0], all = { neg: metal, pos: metal, top: metal, bottom: metal, end: metal }, n = 0.025;
  const span = (a, b) => {
    if (b - a < 0.05) return;
    visible.wallBox(w.orient, w.c, a, b, -n, n, RAIL_H - 0.05, RAIL_H, all);
    visible.wallBox(w.orient, w.c, a, b, -0.05, 0.05, GROUND_Y, 0.08, { neg: [COL.plinth, MAT.facade], pos: [COL.plinth, MAT.facade], top: [COL.stone, 0], end: [COL.plinth, MAT.facade] });
    const posts = Math.max(1, Math.round((b - a) / 1.2));
    for (let i = 0; i <= posts; i++) { const t = a + ((b - a) * i) / posts; visible.wallBox(w.orient, w.c, t - 0.02, t + 0.02, -0.02, 0.02, 0.08, RAIL_H - 0.05, all); }
    const gc = [[0.6, 0.75, 0.78], 0];
    glass.wallBox(w.orient, w.c, a, b, -0.005, 0.005, 0.12, RAIL_H - 0.08, { neg: gc, pos: gc });
    solids.push(w.orient === 'h' ? [a, w.c - 0.05, b, w.c + 0.05] : [w.c - 0.05, a, w.c + 0.05, b]);
  };
  let cur = w.a;
  for (const p of ops) { span(cur, p.t0); cur = p.t1; }
  span(cur, w.b);
}

/** Güneş yolu: yarım saatlik küçük, tam saatlik büyük işaretler. */
export function buildSunPath(points, center, radius) {
  const m = new Mesh();
  for (const p of points) {
    const c = [center[0] + p.vec[0] * radius, center[1] + p.vec[1] * radius, center[2] + p.vec[2] * radius];
    const r = p.major ? radius * 0.0085 : radius * 0.0035;
    octa(m, c, r, [0.95, 0.62, 0.12]);
  }
  return m.data();
}
export function buildSunBall() {
  const m = new Mesh(), N = 20, col = [1, 0.82, 0.3];
  const pt = (i, j) => { const a = (i / N) * 2 * Math.PI, b = (j / (N / 2)) * Math.PI; return [Math.sin(b) * Math.cos(a), Math.cos(b), Math.sin(b) * Math.sin(a)]; };
  for (let j = 0; j < N / 2; j++) for (let i = 0; i < N; i++) m.quad(pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1), [0, 1, 0], col, MAT.emissive);
  return m.data();
}
function octa(m, c, r, col) {
  const P = [[r, 0, 0], [0, 0, r], [-r, 0, 0], [0, 0, -r]].map((v) => [c[0] + v[0], c[1], c[2] + v[2]]);
  const T = [c[0], c[1] + r, c[2]], B = [c[0], c[1] - r, c[2]];
  for (let i = 0; i < 4; i++) { m.quad(P[i], P[(i + 1) % 4], T, T, [0, 1, 0], col, MAT.emissive); m.quad(P[(i + 1) % 4], P[i], B, B, [0, 1, 0], col, MAT.emissive); }
}

export function buildGround(cx, cz, R) {
  const m = new Mesh(), N = 48;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 2 * Math.PI, b = ((i + 1) / N) * 2 * Math.PI, y = GROUND_Y;
    m.quad([cx, y, cz], [cx + Math.cos(b) * R, y, cz + Math.sin(b) * R], [cx + Math.cos(a) * R, y, cz + Math.sin(a) * R], [cx, y, cz], [0, 1, 0], COL.ground, MAT.ground);
  }
  return m.data();
}

/**
 * Işık huzmeleri: her cam açıklığın içinden güneş yönünde uzanan ince dilimler.
 * Dilim gölgede kalan yerlerde gölgelendiricide silinir, böylece huzme duvarda/döşemede biter.
 * Köşe: konum(3), huzme boyunca 0..1 (1)
 */
export function buildShafts(derived, vec) {
  const v = [];
  if (vec[1] < 0.03) return new Float32Array(v);
  for (const p of derived.openings) {
    if (!isGlazed(p.o) || !p.fits || p.wall.kind !== 'exterior') continue;
    const inRoom = derived.byId.get(p.neg) && !isOutdoor(derived.byId.get(p.neg)) ? -1 : 1;   // iç mekânın yönü
    const facing = -(p.orient === 'h' ? vec[2] : vec[0]) * inRoom;
    if (facing < 0.06) continue;
    const { o } = p, y0 = o.sill + 0.06, y1 = o.sill + o.height - 0.06, c = p.c + inRoom * (p.t / 2);
    const at = (t, y) => (p.orient === 'h' ? [t, y, c] : [c, y, t]);
    const run = (q) => { const s = q[1] / vec[1]; const L = Math.min(s, 14); return [q[0] - vec[0] * L, q[1] - vec[1] * L, q[2] - vec[2] * L]; };
    const strip = (a, b) => { const A = run(a), B = run(b); for (const [q, k] of [[a, 0], [b, 0], [B, 1], [a, 0], [B, 1], [A, 1]]) v.push(q[0], q[1], q[2], k); };
    const N = Math.max(5, Math.round(o.width / 0.14));
    for (let i = 0; i <= N; i++) { const t = p.t0 + 0.06 + ((o.width - 0.12) * i) / N; strip(at(t, y0), at(t, y1)); }
    const M = 7;
    for (let i = 0; i <= M; i++) { const y = y0 + ((y1 - y0) * i) / M; strip(at(p.t0 + 0.06, y), at(p.t1 - 0.06, y)); }
  }
  return new Float32Array(v);
}
