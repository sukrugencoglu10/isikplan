/**
 * Oda dikdörtgenlerinden duvar parçaları türetir.
 *
 * Aynı doğru üzerindeki tüm oda kenarları uç noktalarından bölünür; her temel
 * aralığın iki yanındaki oda bulunur ve aynı (neg,pos) çiftine sahip komşu
 * aralıklar birleştirilir. Böylece her parça tek bir oda–oda ya da oda–dış ilişkisidir.
 *
 * orient 'h': duvar x boyunca uzanır, c = y.  neg = üstteki, pos = alttaki oda.
 * orient 'v': duvar y boyunca uzanır, c = x.  neg = soldaki, pos = sağdaki oda.
 */
import { WALL_EXT, WALL_INT, RAIL_T, RAIL_H, isOutdoor, r2, resolveOpening } from './model.js';

const EPS = 0.004;

export function deriveWalls(rooms) {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const lines = new Map();
  const push = (orient, c, a, b, sign, id) => {
    const key = orient + Math.round(c * 100);
    if (!lines.has(key)) lines.set(key, { orient, c: r2(c), edges: [] });
    lines.get(key).edges.push({ a: r2(a), b: r2(b), sign, id });
  };
  for (const r of rooms) {
    push('h', r.y, r.x, r.x + r.w, 1, r.id);
    push('h', r.y + r.d, r.x, r.x + r.w, -1, r.id);
    push('v', r.x, r.y, r.y + r.d, 1, r.id);
    push('v', r.x + r.w, r.y, r.y + r.d, -1, r.id);
  }

  const walls = [];
  for (const { orient, c, edges } of lines.values()) {
    const cuts = [...new Set(edges.flatMap((e) => [e.a, e.b]))].sort((p, q) => p - q);
    let cur = null;
    for (let i = 0; i < cuts.length - 1; i++) {
      const a = cuts[i], b = cuts[i + 1];
      if (b - a < EPS) continue;
      const m = (a + b) / 2;
      const on = edges.filter((e) => e.a <= m && e.b >= m);
      const neg = on.find((e) => e.sign === -1)?.id ?? null;
      const pos = on.find((e) => e.sign === 1)?.id ?? null;
      if (neg === null && pos === null) { cur = null; continue; }
      if (cur && cur.neg === neg && cur.pos === pos && Math.abs(cur.b - a) < EPS) { cur.b = b; continue; }
      cur = { orient, c, a, b, neg, pos };
      walls.push(cur);
    }
  }

  for (const w of walls) {
    const N = byId.get(w.neg), P = byId.get(w.pos);
    const nIn = N && !isOutdoor(N), pIn = P && !isOutdoor(P);
    if (nIn && pIn) w.kind = 'interior';
    else if (nIn || pIn) w.kind = 'exterior';
    else w.kind = 'railing';
    w.t = w.kind === 'interior' ? WALL_INT : w.kind === 'exterior' ? WALL_EXT : RAIL_T;
    w.h = w.kind === 'railing' ? RAIL_H : Math.max(nIn ? N.h : 0, pIn ? P.h : 0);
    w.id = `${w.orient}${Math.round(w.c * 100)}:${Math.round(w.a * 100)}-${Math.round(w.b * 100)}`;
    w.len = w.b - w.a;
  }
  computeCornerExtensions(walls);
  return walls;
}

/** Köşelerin dolması için uçları, dik gelen en kalın duvarın yarısı kadar uzatır. */
function computeCornerExtensions(walls) {
  for (const w of walls) {
    w.ea = 0; w.eb = 0;
    for (const end of ['a', 'b']) {
      const t = w[end];
      let collinear = false, half = 0;
      for (const q of walls) {
        if (q === w) continue;
        if (q.orient === w.orient) {
          if (Math.abs(q.c - w.c) < EPS && (Math.abs(q.a - t) < EPS || Math.abs(q.b - t) < EPS) && q.t >= w.t - EPS) collinear = true;
        } else if (Math.abs(q.c - t) < EPS && q.a - EPS <= w.c && q.b + EPS >= w.c && (q.kind !== 'railing' || w.kind === 'railing')) {
          half = Math.max(half, q.t / 2);
        }
      }
      if (!collinear) w[end === 'a' ? 'ea' : 'eb'] = half;
    }
  }
}

/** Nokta/aralığın üzerinde bulunduğu duvar parçası. */
export function wallAt(walls, orient, c, t) {
  return walls.find((w) => w.orient === orient && Math.abs(w.c - c) < 0.006 && t >= w.a - EPS && t <= w.b + EPS) || null;
}

/** Ekran seçiminde kullanılan en yakın duvar. */
export function nearestWall(walls, x, y, maxDist = 0.6, filter = null) {
  let best = null, bd = maxDist;
  for (const w of walls) {
    if (filter && !filter(w)) continue;
    const t = w.orient === 'h' ? x : y, s = w.orient === 'h' ? y : x;
    const tc = Math.max(w.a, Math.min(w.b, t));
    const dist = Math.hypot(t - tc, s - w.c);
    if (dist < bd) { bd = dist; best = { wall: w, t: tc, dist }; }
  }
  return best;
}

/**
 * Açıklıkları duvarlarla eşleştirir.
 * fits: açıklık tek bir duvar parçasına tümüyle sığıyor mu?
 * link: [neg oda id, pos oda id] — açıklığın bağladığı iki taraf.
 */
export function resolveAll(plan, walls) {
  const byId = new Map(plan.rooms.map((r) => [r.id, r]));
  const out = [];
  for (const o of plan.openings) {
    const p = resolveOpening(o, byId);
    if (!p) continue;
    const wall = wallAt(walls, p.orient, p.c, p.mid);
    p.wall = wall;
    p.fits = !!wall && p.t0 >= wall.a - EPS && p.t1 <= wall.b + EPS;
    p.neg = wall ? wall.neg : null;
    p.pos = wall ? wall.pos : null;
    p.t = wall ? wall.t : WALL_INT;
    // Karşı taraf: barındıran odanın diğer yanındaki oda
    p.other = p.neg === o.roomId ? p.pos : p.neg;
    out.push(p);
  }
  return out;
}

/** Net (duvar içi) alan: aks alanından duvar yarı kalınlıkları düşülür. */
export function netArea(room, walls) {
  let a = room.w * room.d;
  for (const w of walls) if (w.neg === room.id || w.pos === room.id) a -= (w.len * w.t) / 2;
  return Math.max(0, a);
}
