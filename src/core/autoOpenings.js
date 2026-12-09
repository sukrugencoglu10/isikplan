/**
 * Otomatik kapı ve pencere yerleştirme motoru.
 *
 * 1) Giriş kapısı: antre → koridor → salon → mutfak önceliğiyle dış duvara.
 * 2) Erişim ağacı: girişten başlayıp her adımda en ucuz (mimari açıdan en uygun)
 *    komşuluk üzerinden yeni bir oda bağlanır (Prim). Yatak odasından geçerek
 *    mutfağa ulaşmak gibi çözümler pahalıdır; ancak başka yol yoksa seçilir.
 * 3) Ek bağlantılar: salon–mutfak geçişi, balkonun salona açılması.
 * 4) Pencereler: hedef cam alanı tutana kadar en iyi cephelere.
 *
 * Kullanıcının dokunduğu (auto:false) açıklıklar asla değiştirilmez; motor onları
 * mevcut bağlantı kabul eder.
 */
import { createOpening, groupOf, typeOf, isOutdoor, r2, clamp, hasSwing, isGlazed } from './model.js';
import { deriveWalls, resolveAll, netArea } from './walls.js';
import { sectorOf, sectorsOverlap, makeSector } from './swing.js';

/** LINK[bulunulan grup][ulaşılacak grup] → maliyet */
const LINK = {
  hall:    { hall: 0.5, living: 1,   kitchen: 1,   bed: 1,  wet: 1,   ensuite: 7,   outdoor: 6,  store: 1 },
  living:  { hall: 0.8, living: 2,   kitchen: 1.5, bed: 4,  wet: 6,   ensuite: 8,   outdoor: 1,  store: 3 },
  kitchen: { hall: 2,   living: 2,   kitchen: 2,   bed: 9,  wet: 9,   ensuite: 14,  outdoor: 1.6, store: 1.2 },
  bed:     { hall: 8,   living: 9,   kitchen: 12,  bed: 9,  wet: 3.5, ensuite: 0.6, outdoor: 2,  store: 3 },
  store:   { hall: 15,  living: 15,  kitchen: 15,  bed: 15, wet: 15,  ensuite: 15,  outdoor: 15, store: 10 },
  wet:     { hall: 20,  living: 22,  kitchen: 25,  bed: 20, wet: 12,  ensuite: 20,  outdoor: 30, store: 12 },
  ensuite: { hall: 20,  living: 22,  kitchen: 25,  bed: 20, wet: 12,  ensuite: 20,  outdoor: 30, store: 12 },
  outdoor: { hall: 30,  living: 30,  kitchen: 30,  bed: 30, wet: 40,  ensuite: 40,  outdoor: 10, store: 20 },
};
const ENTRY_RANK = { antre: 0, koridor: 1, salon: 2, mutfak: 3 };
/** Mahremiyet sırası: iki odadan "hizmet edilen" taraf (kapıyı barındıran) büyük olandır. */
const PRIVACY = { hall: 0, living: 1, kitchen: 2, bed: 3, store: 4, ensuite: 5, wet: 5, outdoor: 6 };

const END_MARGIN = 0.2;   // duvar köşesine bırakılan pay (dik duvar yarısı + kasa)
const GAP = 0.12;         // aynı duvardaki iki açıklık arası en az mesafe

export const doorKey = (a, b) => `d:${[a, b].sort().join('|')}`;
export const windowKey = (roomId) => `w:${roomId}`;

export function servedRoom(A, B) {
  if (!A) return B;
  if (!B) return A;
  return PRIVACY[groupOf(B)] > PRIVACY[groupOf(A)] ? B : A;
}

/** Plandaki otomatik açıklıkları yeniden üretir; plan.openings'i döndürür (mutasyon yapmaz). */
export function runAuto(plan, bearing = 0) {
  const rooms = plan.rooms;
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const walls = deriveWalls(rooms);
  const suppressed = new Set(plan.suppressed);
  const manual = plan.openings.filter((o) => !o.auto && byId.has(o.roomId));
  const ctx = { byId, walls, placed: resolveAll({ rooms, openings: manual }, walls), out: [...manual] };

  if (rooms.length) {
    placeDoors(ctx, rooms, suppressed);
    placeWindows(ctx, rooms, suppressed, bearing);
  }
  return ctx.out;
}

/** Mevcut açıklıklara dokunmadan, motorun eklemek isteyeceği eksik açıklıklar. */
export function proposeMissing(plan, bearing = 0) {
  return runAuto({ ...plan, openings: plan.openings.map((o) => ({ ...o, auto: false })) }, bearing).filter((o) => o.auto);
}

/** İki komşu oda arasına konabilecek kapı/geçiş; uygun ortak duvar yoksa null. */
export function proposeLink(plan, a, b) {
  const walls = deriveWalls(plan.rooms);
  const segs = walls.filter((w) => w.neg && w.pos && touches(w, a) && touches(w, b));
  const ctx = { byId: new Map(plan.rooms.map((r) => [r.id, r])), walls, placed: resolveAll(plan, walls), out: [] };
  return segs.length && connect(ctx, { k: doorKey(a, b), segs, from: a, to: b }) ? ctx.out[0] : null;
}

export const linkCost = (from, to) => LINK[groupOf(from)][groupOf(to)];

/* ------------------------------------------------------------------ kapılar */

function placeDoors(ctx, rooms, suppressed) {
  const { byId, walls, placed } = ctx;

  // Elle konmuş bağlantılar
  const manualLinks = new Map();
  const manuallyServed = new Set();
  for (const p of placed) {
    if (p.o.kind === 'window' || !p.neg || !p.pos) continue;
    manualLinks.set(doorKey(p.neg, p.pos), true);
    manuallyServed.add(servedRoom(byId.get(p.neg), byId.get(p.pos)).id);
  }

  // Giriş
  const manualEntry = placed.find((p) => p.o.entry);
  let root;
  if (manualEntry) root = byId.get(manualEntry.o.roomId);
  else {
    const cands = rooms.filter((r) => !isOutdoor(r))
      .map((r) => ({ r, rank: ENTRY_RANK[r.type] ?? 9, seg: longest(walls.filter((w) => w.kind === 'exterior' && touches(w, r.id) && (w.neg === null || w.pos === null))) }))
      .sort((a, b) => (a.seg ? 0 : 20) + a.rank - ((b.seg ? 0 : 20) + b.rank) || (b.seg?.len ?? 0) - (a.seg?.len ?? 0));
    root = cands[0]?.r;
    if (!root) return;
    if (!suppressed.has('entry')) {
      const segs = walls.filter((w) => w.kind === 'exterior' && touches(w, root.id) && (w.neg === null || w.pos === null)).sort((a, b) => b.len - a.len);
      for (const seg of segs) {
        if (putDoor(ctx, seg, root, null, { kind: 'door', width: 1.0, height: 2.15, entry: true, key: 'entry' })) break;
      }
    }
  }

  // Komşuluk çiftleri → ortak duvar parçaları
  const shared = new Map();
  for (const w of walls) {
    if (!w.neg || !w.pos) continue;
    const k = doorKey(w.neg, w.pos);
    if (!shared.has(k)) shared.set(k, []);
    shared.get(k).push(w);
  }

  const reached = new Set([root.id]);
  const failed = new Set();
  for (;;) {
    let best = null;
    for (const [k, segs] of shared) {
      const { neg, pos } = segs[0];
      for (const [from, to] of [[neg, pos], [pos, neg]]) {
        if (!reached.has(from) || reached.has(to)) continue;
        const linked = manualLinks.has(k);
        if (!linked && (failed.has(k) || suppressed.has(k))) continue;
        let cost = linked ? -1 : LINK[groupOf(byId.get(from))][groupOf(byId.get(to))];
        if (!linked && manuallyServed.has(to)) cost += 100;
        cost -= Math.min(3, longest(segs).len) * 0.01;
        if (!best || cost < best.cost) best = { cost, k, segs, from, to, linked };
      }
    }
    if (!best) break;
    if (best.linked || connect(ctx, best)) reached.add(best.to);
    else failed.add(best.k);
  }

  // Ek bağlantılar
  for (const [k, segs] of shared) {
    if (suppressed.has(k) || failed.has(k) || linkExists(ctx, k)) continue;
    const A = byId.get(segs[0].neg), B = byId.get(segs[0].pos);
    const g = new Set([groupOf(A), groupOf(B)]);
    const wants = (g.has('living') && g.has('kitchen')) || (g.has('living') && g.has('outdoor'));
    if (wants) {
      const to = servedRoom(A, B), from = to === A ? B : A;
      connect(ctx, { k, segs, from: from.id, to: to.id });
    }
  }
}

const touches = (w, id) => w.neg === id || w.pos === id;
const longest = (segs) => segs.reduce((m, s) => (!m || s.len > m.len ? s : m), null);
const linkExists = (ctx, k) => ctx.placed.some((p) => p.o.kind !== 'window' && p.neg && p.pos && doorKey(p.neg, p.pos) === k);

function connect(ctx, { k, segs, from, to }) {
  const A = ctx.byId.get(from), B = ctx.byId.get(to);
  const host = servedRoom(A, B), other = host === A ? B : A;
  const gs = new Set([groupOf(A), groupOf(B)]);
  const options = [];
  if (gs.has('outdoor')) {
    if (gs.size === 1) options.push({ kind: 'passage', width: 1.0 });
    else options.push({ kind: 'glassDoor', width: gs.has('living') ? 1.8 : 0.9 }, { kind: 'glassDoor', width: 0.9 });
  } else if (gs.has('living') && (gs.has('kitchen') || gs.has('hall'))) {
    options.push({ kind: 'passage', width: gs.has('kitchen') ? 1.6 : 1.4 }, { kind: 'passage', width: 1.1 }, { kind: 'door', width: 0.9 });
  } else if (gs.size === 1 && gs.has('hall')) {
    options.push({ kind: 'passage', width: 1.2 }, { kind: 'passage', width: 0.9 });
  } else if (['wet', 'ensuite', 'store'].includes(groupOf(host))) {
    options.push({ kind: 'door', width: 0.8 }, { kind: 'door', width: 0.7 });
  } else options.push({ kind: 'door', width: 0.9 }, { kind: 'door', width: 0.8 });

  const sorted = [...segs].sort((a, b) => b.len - a.len);
  for (const opt of options) {
    for (const seg of sorted) {
      // Balkon kapısı iç odaya bağlanır ki kanat içeri açılsın
      const h = opt.kind === 'glassDoor' ? other : host;
      if (putDoor(ctx, seg, h, h === host ? other : host, { ...opt, key: k })) return true;
    }
  }
  return false;
}

/** Duvar parçası üzerinde en iyi konum + menteşe + açılış yönünü arar. */
function putDoor(ctx, seg, host, other, spec) {
  const w = spec.width, half = w / 2;
  const lo = seg.a + END_MARGIN + half, hi = seg.b - END_MARGIN - half;
  if (hi < lo - 1e-6) return false;
  const inward = seg.pos === host.id ? 1 : -1;
  const swings = spec.kind === 'door' || (spec.kind === 'glassDoor' && w <= 1.1);
  const onLine = ctx.placed.filter((p) => p.orient === seg.orient && Math.abs(p.c - seg.c) < 0.006);
  const sectors = ctx.placed.filter((p) => hasSwing(p.o)).map(sectorOf);
  const depth = (room) => (seg.orient === 'h' ? room.d : room.w);
  let best = null;

  for (let t = lo; t <= hi + 1e-6; t += Math.max(0.05, (hi - lo) / 40)) {
    const t0 = t - half, t1 = t + half;
    if (onLine.some((p) => t0 < p.t1 + GAP && t1 > p.t0 - GAP)) continue;
    const toA = t0 - seg.a, toB = seg.b - t1;
    if (!swings) {
      const score = Math.abs(toA - toB) * 0.3;   // geçişler ve sürme kapılar ortalanır
      if (!best || score < best.score) best = { score, t, hinge: 0, swing: 'in' };
      continue;
    }
    for (const hinge of [0, 1]) {
      for (const swing of spec.entry ? ['in'] : ['in', 'out']) {
        const dir = swing === 'in' ? inward : -inward;
        const target = swing === 'in' ? host : other;
        let score = Math.min(toA, toB) * 0.6 + (hinge === 0 ? toA : toB) * 0.15;  // köşeye yakın, duvara yaslanan kanat
        if (swing === 'out') score += groupOf(host) === 'wet' && host.w * host.d < 2.6 ? -0.5 : 1.6;
        if (!target || depth(target) < w + 0.25) score += 4;
        const s = makeSector(seg.orient, seg.c, hinge === 0 ? t0 : t1, hinge === 0 ? 1 : -1, dir, w);
        for (const q of sectors) if (sectorsOverlap(s, q)) score += 6;
        // Kanat süpürme alanı, dik duvardaki bir geçişin önünü kapatmasın
        for (const p of ctx.placed) {
          if (p.orient === seg.orient || p.o.kind === 'window') continue;
          const px = p.orient === 'h' ? p.mid : p.c, py = p.orient === 'h' ? p.c : p.mid;
          if (Math.hypot(px - (s.hx + s.vx * w * 0.6), py - (s.hy + s.vy * w * 0.6)) < w * 0.6) score += 1.2;
        }
        if (!best || score < best.score - 1e-9) best = { score, t, hinge, swing };
      }
    }
  }
  if (!best) return false;

  const start = seg.orient === 'h' ? host.x : host.y;
  const side = seg.orient === 'h' ? (inward === 1 ? 'N' : 'S') : (inward === 1 ? 'W' : 'E');
  const maxH = Math.min(host.h, other && !isOutdoor(other) ? other.h : host.h) - 0.1;
  const o = createOpening(spec.kind, {
    roomId: host.id, side, offset: r2(best.t - start), width: w,
    hinge: best.hinge, swing: best.swing, entry: !!spec.entry, auto: true, key: spec.key,
  });
  if (spec.height) o.height = spec.height;
  o.height = r2(Math.min(o.height, maxH));
  commit(ctx, o);
  return true;
}

function commit(ctx, o) {
  ctx.out.push(o);
  const [p] = resolveAll({ rooms: [...ctx.byId.values()], openings: [o] }, ctx.walls);
  ctx.placed.push(p);
}

/* --------------------------------------------------------------- pencereler */

function placeWindows(ctx, rooms, suppressed, bearing) {
  for (const room of rooms) {
    const t = typeOf(room);
    if (!t.win || !t.glazing || suppressed.has(windowKey(room.id))) continue;
    if (ctx.placed.some((p) => p.o.kind === 'window' && !p.o.auto && touchesP(p, room.id))) continue;

    const need = t.glazing * netArea(room, ctx.walls);
    let got = 0;
    for (const p of ctx.placed) if (isGlazed(p.o) && touchesP(p, room.id)) got += p.o.width * p.o.height * 0.8;

    const sill = Math.min(t.win.sill, room.h - 0.9);
    const height = r2(Math.min(t.win.h, room.h - 0.2 - sill));
    const facades = ctx.walls
      .filter((w) => w.kind === 'exterior' && touches(w, room.id))
      .map((w) => ({ w, score: facadeScore(w, room, rooms, bearing, ctx.byId) }))
      .filter((f) => f.score > 0)
      .sort((a, b) => b.score - a.score);

    let used = 0;
    for (const { w } of facades) {
      const wantsSecond = t.group === 'living' && used === 1 && w.len > 2;
      if (got >= need * 0.95 && !wantsSecond) break;
      for (const free of freeIntervals(ctx, w)) {
        const usable = free[1] - free[0];
        if (usable < 0.6) continue;
        let width = clamp(Math.max(need - got, wantsSecond ? 1.6 : 0) / height, t.group === 'wet' || t.group === 'ensuite' ? 0.6 : 0.9, t.win.max);
        // Çok uzun cephede tek dev pencere yerine iki dengeli pencere
        const pair = usable > t.win.max * 2 && need - got > t.win.max * height * 1.1;
        const count = pair ? 2 : 1;
        width = r2(Math.floor(Math.min(width, usable / count - (pair ? 0.4 : 0)) * 10 + 1e-6) / 10);
        if (width < 0.5) continue;
        for (let i = 0; i < count; i++) {
          const mid = free[0] + (usable * (i + 0.5)) / count;
          addWindow(ctx, w, room, mid, width, height, sill);
          got += width * height;
        }
        used++;
        break;
      }
    }
  }
}

const touchesP = (p, id) => p.neg === id || p.pos === id;

function addWindow(ctx, w, room, mid, width, height, sill) {
  const inward = w.pos === room.id ? 1 : -1;
  const side = w.orient === 'h' ? (inward === 1 ? 'N' : 'S') : (inward === 1 ? 'W' : 'E');
  commit(ctx, createOpening('window', {
    roomId: room.id, side, offset: r2(mid - (w.orient === 'h' ? room.x : room.y)),
    width, height, sill: r2(sill), auto: true, key: windowKey(room.id),
  }));
}

/** Duvar parçasında açıklıklardan arta kalan aralıklar (büyükten küçüğe). */
function freeIntervals(ctx, w) {
  const taken = ctx.placed
    .filter((p) => p.orient === w.orient && Math.abs(p.c - w.c) < 0.006 && p.t1 > w.a && p.t0 < w.b)
    .map((p) => [p.t0 - 0.3, p.t1 + 0.3]).sort((a, b) => a[0] - b[0]);
  const out = [];
  let cur = w.a + 0.3;
  for (const [a, b] of taken) { if (a > cur) out.push([cur, a]); cur = Math.max(cur, b); }
  if (w.b - 0.3 > cur) out.push([cur, w.b - 0.3]);
  return out.sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
}

/** Dış normalin coğrafi azimutu (0 = kuzey, saat yönünde). */
export function facadeAzimuth(wall, roomId, bearing) {
  const outward = wall.pos === roomId ? -1 : 1;
  const planAz = wall.orient === 'h' ? (outward === -1 ? 0 : 180) : (outward === 1 ? 90 : 270);
  return (planAz + bearing + 360) % 360;
}

function facadeScore(w, room, rooms, bearing, byId) {
  // Cephenin önünde 1.2 m'den yakın başka bir hacim varsa pencere açma
  const outward = w.pos === room.id ? -1 : 1;
  const m = (w.a + w.b) / 2;
  const otherId = w.pos === room.id ? w.neg : w.pos;
  for (const d of [0.4, 0.8, 1.2]) {
    const s = w.c + outward * d;
    const [x, y] = w.orient === 'h' ? [m, s] : [s, m];
    if (rooms.some((r) => r.id !== room.id && r.id !== otherId && !isOutdoor(r) && x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.d)) return 0;
  }
  const az = facadeAzimuth(w, room.id, bearing);
  const south = (1 + Math.cos(((az - 170) * Math.PI) / 180)) / 2;
  const balconyPenalty = otherId && isOutdoor(byId.get(otherId)) ? 0.2 : 0;
  return 0.35 + south * 0.45 + (Math.min(w.len, 4) / 4) * 0.5 - balconyPenalty;
}
