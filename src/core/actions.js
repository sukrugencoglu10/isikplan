/** Plan üzerinde üst düzey düzenleme işlemleri (editör ve paneller ortak kullanır). */
import { createRoom, createOpening, typeOf, uniqueName, uid, r2, clamp, MIN_ROOM, planBounds, resolveOpening, isOutdoor } from './model.js';
import { deriveWalls } from './walls.js';
import { windowKey, servedRoom } from './autoOpenings.js';

/** 'd:a|b' ve 'w:a' anahtarlarındaki oda kimlikleri. */
export const keyRooms = (k) => k.slice(2).split('|');

/** Yeni odayı, mevcut planla en uzun ortak kenarı verecek boş konuma koyar. */
export function findSpot(rooms, w, d) {
  if (!rooms.length) return { x: 0, y: 0 };
  const b = planBounds(rooms);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const xs = new Set(), ys = new Set();
  for (const r of rooms) {
    [r.x, r.x + r.w, r.x - w, r.x + r.w - w].forEach((v) => xs.add(r2(v)));
    [r.y, r.y + r.d, r.y - d, r.y + r.d - d].forEach((v) => ys.add(r2(v)));
  }
  let best = null;
  for (const x of xs) for (const y of ys) {
    let shared = 0, hit = false;
    for (const r of rooms) {
      const ox = Math.min(x + w, r.x + r.w) - Math.max(x, r.x);
      const oy = Math.min(y + d, r.y + r.d) - Math.max(y, r.y);
      if (ox > 0.01 && oy > 0.01) { hit = true; break; }
      if (Math.abs(ox) < 0.01 && oy > 0) shared += oy;
      if (Math.abs(oy) < 0.01 && ox > 0) shared += ox;
    }
    if (hit || shared < 1.2) continue;
    const score = shared - Math.hypot(x + w / 2 - cx, y + d / 2 - cy) * 0.35;
    if (!best || score > best.score) best = { score, x, y };
  }
  return best ?? { x: r2(b.x1), y: r2(b.y0) };
}

export function addRoom(store, type, props = {}) {
  const base = createRoom(type, props);
  const pos = props.x === undefined ? findSpot(store.plan.rooms, base.w, base.d) : {};
  const room = { ...base, ...pos, name: props.name ?? uniqueName(store.plan, typeOf(base).label) };
  store.edit((p) => p.rooms.push(room), { auto: true });
  store.select('room', room.id);
  return room;
}

export function deleteRoom(store, id) {
  store.edit((p) => {
    p.rooms = p.rooms.filter((r) => r.id !== id);
    p.openings = p.openings.filter((o) => o.roomId !== id);
    p.suppressed = p.suppressed.filter((k) => !keyRooms(k).includes(id));
  }, { auto: true });
}

export function duplicateRoom(store, id) {
  const r = store.plan.rooms.find((q) => q.id === id);
  if (!r) return null;
  return addRoom(store, r.type, { w: r.w, d: r.d, h: r.h });
}

export function rotateRoom(store, id) {
  store.edit((p) => { const r = p.rooms.find((q) => q.id === id); [r.w, r.d] = [r.d, r.w]; }, { auto: true });
}

export function updateRoom(store, id, patch) {
  store.edit((p) => {
    const r = p.rooms.find((q) => q.id === id);
    if (!r) return;
    const { w, d, ...rest } = patch;
    if (rest.type && r.name.startsWith(typeOf(r).label)) rest.name = uniqueName({ rooms: p.rooms.filter((q) => q !== r) }, typeOf({ type: rest.type }).label);
    Object.assign(r, rest);
    if (w !== undefined) moveEdge(p.rooms, r, 'E', r2(r.x + w), store.view.linkWalls);
    if (d !== undefined) moveEdge(p.rooms, r, 'S', r2(r.y + d), store.view.linkWalls);
  }, { auto: true });
}

/**
 * Odanın bir kenarını yeni koordinata taşır. linked ise aynı duvarı paylaşan
 * (zincirleme bitişik) komşu kenarlar da birlikte taşınır; boşluk oluşmaz.
 */
export function moveEdge(rooms, room, side, value, linked) {
  const horiz = side === 'N' || side === 'S';
  const [pos, size, aPos, aSize] = horiz ? ['y', 'd', 'x', 'w'] : ['x', 'w', 'y', 'd'];
  const farSide = side === 'S' || side === 'E';
  const cur = r2(farSide ? room[pos] + room[size] : room[pos]);
  const edges = [];
  for (const r of rooms) {
    if (Math.abs(r[pos] - cur) < 0.006) edges.push({ r, far: false, a: r[aPos], b: r[aPos] + r[aSize] });
    if (Math.abs(r[pos] + r[size] - cur) < 0.006) edges.push({ r, far: true, a: r[aPos], b: r[aPos] + r[aSize] });
  }
  const self = edges.find((e) => e.r === room && e.far === farSide);
  const group = new Set([self]);
  if (linked) {
    for (let grown = true; grown;) {
      grown = false;
      for (const e of edges) {
        if (group.has(e)) continue;
        // Yalnızca karşı yüzü paylaşanlar ya da zincirdeki komşular (uzunluğu > 5 cm örtüşme)
        if ([...group].some((g) => g.far !== e.far && Math.min(g.b, e.b) - Math.max(g.a, e.a) > 0.05)) { group.add(e); grown = true; }
      }
    }
  }
  let lo = -Infinity, hi = Infinity;
  for (const e of group) {
    if (e.far) lo = Math.max(lo, e.r[pos] + MIN_ROOM);
    else hi = Math.min(hi, e.r[pos] + e.r[size] - MIN_ROOM);
  }
  const v = r2(clamp(value, lo, Math.max(lo, hi)));
  for (const e of group) {
    if (e.far) e.r[size] = r2(v - e.r[pos]);
    else { e.r[size] = r2(e.r[pos] + e.r[size] - v); e.r[pos] = v; }
  }
  return v;
}

/* ---------------------------------------------------------------- açıklıklar */

/** Kullanıcı bir pencereye dokununca o odanın tüm pencereleri kullanıcıya geçer. */
export function claim(plan, o) {
  if (o.kind === 'window') {
    for (const q of plan.openings) if (q.kind === 'window' && q.roomId === o.roomId) q.auto = false;
  }
  o.auto = false;
}

export function updateOpening(store, id, patch) {
  store.edit((p) => {
    const o = p.openings.find((q) => q.id === id);
    if (!o) return;
    claim(p, o);
    Object.assign(o, patch);
    if (patch.entry) for (const q of p.openings) if (q !== o && q.entry) { q.entry = false; q.auto = false; }
  });
}

/** Duvarın iki yanından açıklığı barındıracak oda: balkon yerine iç mekân, koridor yerine oda. */
function defaultHost(plan, kind, wall) {
  const A = plan.rooms.find((r) => r.id === wall.neg), B = plan.rooms.find((r) => r.id === wall.pos);
  if (!A || !B) return (A ?? B).id;
  if (isOutdoor(A) !== isOutdoor(B)) return (isOutdoor(A) ? B : A).id;
  return servedRoom(A, B).id;
}

/** Açıklığı bir duvar parçasının t konumuna taşır (başka duvara geçebilir). */
export function placeOnWall(plan, o, wall, t) {
  const half = o.width / 2, lo = wall.a + half + 0.08, hi = wall.b - half - 0.08;
  const tt = hi >= lo ? clamp(t, lo, hi) : (wall.a + wall.b) / 2;
  const hostId = wall.neg === o.roomId || wall.pos === o.roomId ? o.roomId : defaultHost(plan, o.kind, wall);
  const host = plan.rooms.find((r) => r.id === hostId);
  const inward = wall.pos === hostId ? 1 : -1;
  o.roomId = hostId;
  o.side = wall.orient === 'h' ? (inward === 1 ? 'N' : 'S') : (inward === 1 ? 'W' : 'E');
  o.offset = r2(tt - (wall.orient === 'h' ? host.x : host.y));
}

export function moveOpening(store, id, wall, t) {
  store.edit((p) => {
    const o = p.openings.find((q) => q.id === id);
    if (!o) return;
    claim(p, o);
    placeOnWall(p, o, wall, t);
  });
}

export function addOpening(store, kind, wall, t, hostPref = null) {
  const o = createOpening(kind, { roomId: hostPref });
  o.width = r2(Math.max(0.5, Math.min(o.width, Math.floor((wall.b - wall.a - 0.2) * 10) / 10)));
  store.edit((p) => {
    placeOnWall(p, o, wall, t);
    const host = p.rooms.find((r) => r.id === o.roomId);
    if (kind === 'window') {
      const w = typeOf(host).win;
      if (w) { o.sill = w.sill; o.height = r2(Math.min(w.h, host.h - 0.2 - w.sill)); }
    }
    if (kind === 'door' && (wall.neg === null || wall.pos === null) && !p.openings.some((q) => q.entry)) { o.entry = true; o.width = Math.max(o.width, 1); }
    p.openings.push(o);
    claim(p, o);
  });
  store.select('opening', o.id);
  return o;
}

export function deleteOpening(store, id) {
  store.edit((p) => {
    const o = p.openings.find((q) => q.id === id);
    if (!o) return;
    if (o.kind === 'window') { claim(p, o); if (!p.suppressed.includes(windowKey(o.roomId))) p.suppressed.push(windowKey(o.roomId)); }
    else if (o.key && !p.suppressed.includes(o.key)) p.suppressed.push(o.key);
    p.openings = p.openings.filter((q) => q !== o);
  });
}

/** Tek bir odanın açıklıklarını yeniden otomatiğe bırakır. */
export function releaseRoom(store, roomId) {
  store.edit((p) => {
    const walls = deriveWalls(p.rooms);
    const byId = new Map(p.rooms.map((r) => [r.id, r]));
    p.openings = p.openings.filter((o) => {
      const q = resolveOpening(o, byId);
      if (!q) return false;
      if (o.roomId === roomId) return false;
      const w = walls.find((v) => v.orient === q.orient && Math.abs(v.c - q.c) < 0.006 && q.mid >= v.a && q.mid <= v.b);
      return !(w && (w.neg === roomId || w.pos === roomId) && o.kind !== 'window');
    });
    p.suppressed = p.suppressed.filter((k) => !keyRooms(k).includes(roomId) && k !== 'entry');
    p.autoMode = true;
  }, { auto: true });
}

export function duplicateOpening(store, id) {
  const o = store.plan.openings.find((q) => q.id === id);
  if (!o) return;
  const copy = { ...o, id: uid('o'), auto: false, entry: false, offset: r2(o.offset + o.width + 0.3) };
  store.edit((p) => { p.openings.push(copy); claim(p, copy); });
  store.select('opening', copy.id);
}
