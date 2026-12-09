/**
 * Plan veri modeli.
 *
 * Koordinat sistemi: birim metre, x sağa, y aşağı (2D plan). 3B sahnede y → z olur.
 * Odalar eksen hizalı dikdörtgenlerdir; x/y/w/d duvar EKSENLERİNE göredir.
 *
 * Açıklıklar (kapı/pencere/geçiş) mutlak koordinatla değil, bir odanın kenarına
 * bağlı saklanır: { roomId, side, offset }. Böylece oda taşınınca birlikte gider.
 */

export const WALL_EXT = 0.24;
export const WALL_INT = 0.12;
export const RAIL_T = 0.06;
export const RAIL_H = 1.05;
export const MIN_ROOM = 0.8;

export const SIDES = ['N', 'E', 'S', 'W'];
export const SIDE_LABEL = { N: 'Üst', E: 'Sağ', S: 'Alt', W: 'Sol' };

/** group: erişim kurallarında kullanılan sınıf. glazing: hedef cam alanı / döşeme alanı. */
export const ROOM_TYPES = {
  salon:    { label: 'Salon',            group: 'living',  w: 5.0, d: 4.2, color: '#f1dfb8', floor: 'wood',  glazing: 0.2,  win: { max: 2.4, h: 1.6, sill: 0.6 }, minArea: 12, minSide: 2.8, habitable: true },
  yatak:    { label: 'Yatak Odası',      group: 'bed',     w: 3.8, d: 3.6, color: '#cfdbe6', floor: 'wood',  glazing: 0.13, win: { max: 1.8, h: 1.4, sill: 0.8 }, minArea: 8,  minSide: 2.5, habitable: true },
  cocuk:    { label: 'Çocuk Odası',      group: 'bed',     w: 3.2, d: 3.4, color: '#dcd5e8', floor: 'wood',  glazing: 0.14, win: { max: 1.8, h: 1.4, sill: 0.8 }, minArea: 7,  minSide: 2.3, habitable: true },
  calisma:  { label: 'Çalışma Odası',    group: 'bed',     w: 3.0, d: 3.0, color: '#d3e0d0', floor: 'wood',  glazing: 0.16, win: { max: 1.8, h: 1.4, sill: 0.8 }, minArea: 6,  minSide: 2.0, habitable: true },
  mutfak:   { label: 'Mutfak',           group: 'kitchen', w: 3.0, d: 3.6, color: '#f0d3c0', floor: 'tile',  glazing: 0.13, win: { max: 1.8, h: 1.2, sill: 1.0 }, minArea: 5,  minSide: 1.8, habitable: true },
  banyo:    { label: 'Banyo',            group: 'wet',     w: 2.2, d: 2.4, color: '#bfdfe2', floor: 'tile',  glazing: 0.06, win: { max: 0.8, h: 0.6, sill: 1.6 }, minArea: 3,  minSide: 1.5, habitable: false },
  ebanyo:   { label: 'Ebeveyn Banyosu',  group: 'ensuite', w: 1.9, d: 2.2, color: '#c6e0dc', floor: 'tile',  glazing: 0.06, win: { max: 0.8, h: 0.6, sill: 1.6 }, minArea: 2.6, minSide: 1.4, habitable: false },
  wc:       { label: 'WC',               group: 'wet',     w: 1.4, d: 1.6, color: '#c9e4ea', floor: 'tile',  glazing: 0.06, win: { max: 0.6, h: 0.6, sill: 1.6 }, minArea: 1.2, minSide: 0.9, habitable: false },
  antre:    { label: 'Antre',            group: 'hall',    w: 2.0, d: 2.4, color: '#e6e3da', floor: 'stone', glazing: 0,    win: { max: 1.2, h: 1.2, sill: 0.9 }, minArea: 1.5, minSide: 1.1, habitable: false },
  koridor:  { label: 'Koridor',          group: 'hall',    w: 4.0, d: 1.3, color: '#e9e6de', floor: 'wood',  glazing: 0.06, win: { max: 1.0, h: 1.3, sill: 0.9 }, minArea: 1,   minSide: 0.95, habitable: false },
  balkon:   { label: 'Balkon',           group: 'outdoor', w: 3.2, d: 1.5, color: '#d9dfc6', floor: 'deck',  glazing: 0,    win: null,                            minArea: 1.5, minSide: 0.9, habitable: false },
  kiler:    { label: 'Kiler / Depo',     group: 'store',   w: 1.6, d: 1.6, color: '#dcd2c4', floor: 'stone', glazing: 0,    win: null,                            minArea: 0.8, minSide: 0.8, habitable: false },
};

export const OPENING_KINDS = {
  door:      { label: 'Kapı',           width: 0.9, height: 2.1, sill: 0 },
  glassDoor: { label: 'Cam balkon kapısı', width: 1.6, height: 2.2, sill: 0 },
  passage:   { label: 'Geçiş boşluğu',  width: 1.4, height: 2.3, sill: 0 },
  window:    { label: 'Pencere',        width: 1.4, height: 1.4, sill: 0.8 },
};

export const r2 = (v) => Math.round(v * 100) / 100;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let seq = 0;
export function uid(prefix = 'r') {
  seq = (seq + 1) % 46656;
  return prefix + Date.now().toString(36).slice(-5) + seq.toString(36).padStart(3, '0');
}

export const typeOf = (room) => ROOM_TYPES[room.type] || ROOM_TYPES.salon;
export const groupOf = (room) => typeOf(room).group;
export const isOutdoor = (room) => groupOf(room) === 'outdoor';

export function createRoom(type, props = {}) {
  const t = ROOM_TYPES[type] || ROOM_TYPES.salon;
  return { id: uid('r'), type, name: t.label, x: 0, y: 0, w: t.w, d: t.d, h: 2.7, ...props };
}

export function createOpening(kind, props = {}) {
  const k = OPENING_KINDS[kind];
  return {
    id: uid('o'), kind, roomId: null, side: 'N', offset: 1,
    width: k.width, height: k.height, sill: k.sill,
    hinge: 0, swing: 'in', entry: false, auto: false, ...props,
  };
}

export function emptyPlan(name = 'Yeni plan') {
  return { name, rooms: [], openings: [], suppressed: [], autoMode: true };
}

/** Aynı tipte oda varsa "Yatak Odası 2" gibi benzersiz ad üretir. */
export function uniqueName(plan, base) {
  const names = new Set(plan.rooms.map((r) => r.name));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}

/** Odanın bir kenarının çizgisel tanımı. inward: odanın içine bakan işaret (+/-). */
export function sideLine(room, side) {
  switch (side) {
    case 'N': return { orient: 'h', c: room.y, a: room.x, len: room.w, inward: 1 };
    case 'S': return { orient: 'h', c: r2(room.y + room.d), a: room.x, len: room.w, inward: -1 };
    case 'W': return { orient: 'v', c: room.x, a: room.y, len: room.d, inward: 1 };
    default:  return { orient: 'v', c: r2(room.x + room.w), a: room.y, len: room.d, inward: -1 };
  }
}

/** Açıklığı mutlak koordinata çevirir. Oda yoksa null. */
export function resolveOpening(o, roomsById) {
  const room = roomsById.get(o.roomId);
  if (!room) return null;
  const ln = sideLine(room, o.side);
  const mid = ln.a + o.offset;
  return {
    o, orient: ln.orient, c: ln.c, mid,
    t0: mid - o.width / 2, t1: mid + o.width / 2,
    inward: ln.inward,
    swingDir: o.swing === 'in' ? ln.inward : -ln.inward,
    x: ln.orient === 'h' ? mid : ln.c,
    y: ln.orient === 'h' ? ln.c : mid,
  };
}

export const hasSwing = (o) => o.kind === 'door' || (o.kind === 'glassDoor' && o.width <= 1.1);
export const isPassable = (o) => o.kind !== 'window';
export const isGlazed = (o) => o.kind === 'window' || o.kind === 'glassDoor';

export function planBounds(rooms) {
  if (!rooms.length) return { x0: 0, y0: 0, x1: 10, y1: 8, w: 10, d: 8 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rooms) {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.d);
  }
  return { x0, y0, x1, y1, w: x1 - x0, d: y1 - y0 };
}

export function roomAt(rooms, x, y) {
  for (let i = rooms.length - 1; i >= 0; i--) {
    const r = rooms[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.d) return r;
  }
  return null;
}

/** Dışarıdan gelen JSON'u güvenli bir plana dönüştürür; kullanılamazsa hata fırlatır. */
export function sanitizePlan(raw) {
  const src = raw && raw.plan ? raw.plan : raw;
  if (!src || !Array.isArray(src.rooms)) throw new Error('Dosyada "rooms" listesi bulunamadı.');
  const num = (v, def, lo, hi) => (Number.isFinite(+v) && v !== null && v !== '' ? clamp(+v, lo, hi) : def);
  const plan = emptyPlan(String(src.name || 'İçe aktarılan plan').slice(0, 80));
  plan.autoMode = src.autoMode !== false;
  const ids = new Set();
  for (const r of src.rooms) {
    if (!r || typeof r !== 'object') continue;
    const type = Object.hasOwn(ROOM_TYPES, r.type) ? r.type : 'salon';
    let id = String(r.id || uid('r'));
    if (ids.has(id)) id = uid('r');
    ids.add(id);
    plan.rooms.push(createRoom(type, {
      id, name: String(r.name || ROOM_TYPES[type].label).slice(0, 40),
      x: r2(num(r.x, 0, -500, 500)), y: r2(num(r.y, 0, -500, 500)),
      w: r2(num(r.w, 3, MIN_ROOM, 60)), d: r2(num(r.d, 3, MIN_ROOM, 60)), h: r2(num(r.h, 2.7, 2, 6)),
    }));
  }
  for (const o of Array.isArray(src.openings) ? src.openings : []) {
    if (!o || !Object.hasOwn(OPENING_KINDS, o.kind) || !ids.has(String(o.roomId)) || !SIDES.includes(o.side)) continue;
    const k = OPENING_KINDS[o.kind];
    plan.openings.push(createOpening(o.kind, {
      id: String(o.id || uid('o')), roomId: String(o.roomId), side: o.side,
      offset: r2(num(o.offset, 1, 0, 60)), width: r2(num(o.width, k.width, 0.4, 8)),
      height: r2(num(o.height, k.height, 0.3, 5)), sill: r2(num(o.sill, k.sill, 0, 4)),
      hinge: o.hinge ? 1 : 0, swing: o.swing === 'out' ? 'out' : 'in',
      entry: !!o.entry, auto: !!o.auto, key: o.key ? String(o.key) : undefined,
    }));
  }
  plan.suppressed = (Array.isArray(src.suppressed) ? src.suppressed : []).map(String);
  return plan;
}
