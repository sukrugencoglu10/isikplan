/**
 * Plan denetimi bulgularını otomatik düzeltir.
 *
 * Her bulgu türü için aday çözümler üretilir; her aday planın bir kopyasında denenir ve
 * plan yeniden denetlenir. Bir aday ancak bulguyu giderir VE toplam sorun puanını düşürürse
 * kabul edilir; kabul edilenler arasından en az değişiklik yapan seçilir. Böylece bir düzeltme
 * başka yerde daha büyük bir sorun yaratamaz ve "hepsini düzelt" her zaman sonlanır.
 */
import { typeOf, groupOf, isOutdoor, isPassable, hasSwing, r2 } from './model.js';
import { deriveWalls, resolveAll, netArea } from './walls.js';
import { validate } from './validate.js';
import { runAuto, proposeLink, proposeMissing, linkCost, doorKey, windowKey } from './autoOpenings.js';
import { moveEdge, placeOnWall, claim, keyRooms } from './actions.js';

const WEIGHT = { error: 12, warn: 3 };
const MIN_WIDTH = { door: 0.7, glassDoor: 0.8, passage: 0.8, window: 0.5 };
const SIDE_TR = { N: 'üst', E: 'sağ', S: 'alt', W: 'sol' };
const cm = (m) => `${Math.round(Math.abs(m) * 100)} cm`;

const clone = (plan) => JSON.parse(JSON.stringify(plan));
const roomOf = (p, id) => p.rooms.find((r) => r.id === id);
const openingOf = (p, id) => p.openings.find((o) => o.id === id);
const touches = (w, id) => w.neg === id || w.pos === id;

function check(plan) {
  const walls = deriveWalls(plan.rooms);
  return validate(plan, walls, resolveAll(plan, walls));
}
const scoreOf = (issues) => issues.reduce((s, i) => s + WEIGHT[i.level], 0);
export const issueKey = (i) => `${i.code}:${[...i.rooms].sort()}:${[...i.openings].sort()}`;
const same = (a, b) => a.code === b.code && (a.msg === b.msg || issueKey(a) === issueKey(b));

/** Tek bulgu için en iyi çözüm: { plan, note } ya da null. Verilen planı değiştirmez. */
export function findFix(plan, issue, { bearing = 0, prefer = null } = {}) {
  const before = scoreOf(check(plan));
  let best = null;
  /** edit planı değiştirir; false dönerse aday geçersizdir. rooms: odalar değişti, otomatik açıklıklar yenilensin. */
  const attempt = (cost, note, edit, { rooms = false } = {}) => {
    if (best && cost >= best.total) return;
    const p = clone(plan);
    if (edit(p) === false) return;
    if (rooms && p.autoMode) p.openings = runAuto(p, bearing);
    const issues = check(p), score = scoreOf(issues), total = score + cost;
    if (score >= before || (best && total >= best.total - 1e-9) || issues.some((i) => same(i, issue))) return;
    best = { plan: p, note: typeof note === 'function' ? note(p) : note, total };
  };
  FIXERS[issue.code]?.({ plan, issue, attempt, bearing, prefer });
  return best && { plan: best.plan, note: best.note };
}

/** Düzeltilebilen her şeyi sırayla düzeltir: { plan, notes, left }. */
export function findAllFixes(plan, opts = {}) {
  const notes = [];
  let cur = plan, left = check(cur);
  for (let guard = 0; guard < 80; guard++) {
    let fix = null;
    for (const issue of left) if ((fix = findFix(cur, issue, opts))) break;
    if (!fix) break;
    cur = fix.plan; notes.push(fix.note); left = check(cur);
  }
  return { plan: cur, notes, left };
}

/** Otomatik çözüm bulunamayınca kullanıcıya ne yapabileceğini söyler. */
export function adviceFor(issue) {
  return {
    dark: 'Odanın pencere açılabilecek bir dış cephesi yok. Odayı dış duvara taşıyın ya da tipini değiştirin.',
    'private-path': 'Odanın kapı açılabilecek bir koridor, antre veya salon komşusu yok. Odayı ortak bir alana bitiştirin.',
    unreachable: 'Kapının sığacağı uygun bir ortak duvar yok. Odayı başka bir odaya en az 1,2 m boyunca bitiştirin.',
    overlap: 'Başka sorun yaratmadan ayrılamıyor. Odalardan birini elle taşıyın ya da küçültün.',
    'no-entry': 'Giriş kapısının sığacağı bir dış duvar bulunamadı.',
  }[issue.code] ?? 'Başka bir sorun yaratmadan düzeltilemiyor; elle düzenleyin.';
}

/* ------------------------------------------------------------ mağaza bağlantısı */

const options = (store) => ({ bearing: store.sun.bearing, prefer: store.selectedRoom?.id ?? null });
const apply = (store, plan) => store.edit((p) => { p.rooms = plan.rooms; p.openings = plan.openings; p.suppressed = plan.suppressed; });

/** Bulguyu düzeltir; yapılan işlemin açıklamasını, çözüm yoksa null döndürür. Tek geri alma adımıdır. */
export function fixIssue(store, issue) {
  const fix = findFix(store.plan, issue, options(store));
  if (!fix) return null;
  apply(store, fix.plan);
  return fix.note;
}

export function fixAll(store) {
  const res = findAllFixes(store.plan, options(store));
  if (res.notes.length) apply(store, res.plan);
  return res;
}

/* -------------------------------------------------------------- oda işlemleri */

const shiftNote = (name, dx, dy) => {
  const parts = [];
  if (Math.abs(dx) > 0.004) parts.push(`${cm(dx)} ${dx > 0 ? 'sağa' : 'sola'}`);
  if (Math.abs(dy) > 0.004) parts.push(`${cm(dy)} ${dy > 0 ? 'aşağı' : 'yukarı'}`);
  return `${name} ${parts.join(', ')} taşındı.`;
};

function translate(p, ids, dx, dy) {
  for (const r of p.rooms) if (ids.has(r.id)) { r.x = r2(r.x + dx); r.y = r2(r.y + dy); }
}

/** Oda grubunu diğerlerine bitişik, çakışmasız en yakın konumlara götüren ötelemeler. */
function nearbySpots(rooms, ids, limit = 14) {
  const mine = rooms.filter((r) => ids.has(r.id)), rest = rooms.filter((r) => !ids.has(r.id));
  const offsets = (pos, size) => {
    const s = new Set([0]);
    for (const a of mine) for (const b of rest) for (const e of [b[pos], b[pos] + b[size]]) { s.add(r2(e - a[pos])); s.add(r2(e - a[pos] - a[size])); }
    return [...s].sort((p, q) => Math.abs(p) - Math.abs(q)).slice(0, 60);
  };
  const out = [];
  for (const dx of offsets('x', 'w')) for (const dy of offsets('y', 'd')) {
    if (!dx && !dy) continue;
    let shared = 0, hit = false;
    for (const a of mine) {
      for (const b of rest) {
        const ox = Math.min(a.x + dx + a.w, b.x + b.w) - Math.max(a.x + dx, b.x);
        const oy = Math.min(a.y + dy + a.d, b.y + b.d) - Math.max(a.y + dy, b.y);
        if (ox > 0.01 && oy > 0.01) { hit = true; break; }
        if (Math.abs(ox) < 0.01 && oy > 0) shared = Math.max(shared, oy);
        if (Math.abs(oy) < 0.01 && ox > 0) shared = Math.max(shared, ox);
      }
      if (hit) break;
    }
    if (!hit && shared >= 1) out.push({ dx, dy, dist: Math.hypot(dx, dy) });
  }
  return out.sort((a, b) => a.dist - b.dist).slice(0, limit);
}

/** Ortak duvarla birbirine bağlı oda kümesi. */
function cluster(rooms, id) {
  const walls = deriveWalls(rooms).filter((w) => w.neg && w.pos), seen = new Set([id]);
  for (let grown = true; grown;) {
    grown = false;
    for (const w of walls) if (seen.has(w.neg) !== seen.has(w.pos)) { seen.add(w.neg); seen.add(w.pos); grown = true; }
  }
  return seen;
}

/**
 * Planı bir çizgiden keserek araya şerit ekler: çizgiyi kapsayan odalar uzar, ötesindekiler kayar.
 * Komşuluklar korunduğu için çakışma ya da boşluk oluşmaz.
 */
function insertStrip(p, axis, at, delta) {
  const [pos, size, sides] = axis === 'x' ? ['x', 'w', 'NS'] : ['y', 'd', 'WE'];
  for (const r of p.rooms) {
    if (r[pos] >= at) { r[pos] = r2(r[pos] + delta); continue; }
    if (r[pos] + r[size] <= at) continue;
    for (const o of p.openings) if (o.roomId === r.id && sides.includes(o.side) && r[pos] + o.offset > at) o.offset = r2(o.offset + delta);
    r[size] = r2(r[size] + delta);
  }
}

/* ---------------------------------------------------------- açıklık işlemleri */

function removeOpening(p, o) {
  if (o.kind !== 'window' && o.key && !p.suppressed.includes(o.key)) p.suppressed.push(o.key);
  p.openings = p.openings.filter((q) => q !== o);
}

/** Odaya ait "geri getirme" kayıtlarını siler ve eksik açıklıklardan seçilenleri ekler. */
function addMissing(p, bearing, want, unsuppress) {
  p.suppressed = p.suppressed.filter((k) => !unsuppress(k));
  const walls = deriveWalls(p.rooms);
  const added = resolveAll({ rooms: p.rooms, openings: proposeMissing(p, bearing) }, walls).filter(want).map((q) => q.o);
  p.openings.push(...added);
  return added.length > 0;
}

function addLink(p, a, b) {
  const o = proposeLink(p, a, b);
  if (!o) return false;
  p.suppressed = p.suppressed.filter((k) => k !== doorKey(a, b));
  p.openings.push(o);
  return true;
}

const neighbours = (plan, id) => [...new Set(deriveWalls(plan.rooms).filter((w) => w.neg && w.pos && touches(w, id)).map((w) => (w.neg === id ? w.pos : w.neg)))];

const title = (plan, o) => (o.entry ? 'Giriş kapısı' : `${roomOf(plan, o.roomId)?.name ?? 'Oda'} ${{ door: 'kapısı', glassDoor: 'balkon kapısı', passage: 'geçişi', window: 'penceresi' }[o.kind]}`);

/** Açıklığı, barındıran odanın duvarlarında sığdığı en yakın yerlere oturtmayı dener. */
function trySeats(ctx, id, base = 0) {
  const { plan, attempt } = ctx, o = openingOf(plan, id);
  const walls = deriveWalls(plan.rooms), [cur] = resolveAll({ rooms: plan.rooms, openings: [o] }, walls);
  const others = resolveAll({ rooms: plan.rooms, openings: plan.openings.filter((q) => q.id !== id) }, walls);
  const allowed = (w) => {
    if (w.kind === 'railing' || !touches(w, o.roomId)) return false;
    const toVoid = !w.neg || !w.pos;
    return o.kind === 'window' ? w.kind === 'exterior' : o.entry ? toVoid : !toVoid;
  };
  for (const w of walls.filter(allowed)) {
    const samePlace = w.orient === cur.orient && Math.abs(w.c - cur.c) < 0.006;
    const samePair = cur.wall && w.neg === cur.neg && w.pos === cur.pos;
    const line = others.filter((q) => q.orient === w.orient && Math.abs(q.c - w.c) < 0.006);
    const target = w.orient === 'h' ? cur.x : cur.y, off = Math.abs((w.orient === 'h' ? cur.y : cur.x) - w.c);
    const top = w.h - 0.1;
    for (let width = o.width; width >= MIN_WIDTH[o.kind] - 1e-6; width = r2(width - 0.1)) {
      const lo = w.a + width / 2 + 0.1, hi = w.b - width / 2 - 0.1, spots = [];
      for (let t = lo; t <= hi + 1e-6; t += 0.05) if (!line.some((q) => t - width / 2 < q.t1 + 0.1 && t + width / 2 > q.t0 - 0.1)) spots.push(t);
      if (!spots.length) continue;
      const near = spots.reduce((m, t) => (Math.abs(t - target) < Math.abs(m - target) ? t : m));
      for (const t of new Set([near, spots[0], spots.at(-1)])) {
        const cost = base + Math.hypot(t - target, off) * 0.5 + (o.width - width) + (samePlace ? 0 : 0.6) + (samePair || o.kind === 'window' ? 0 : 1.2);
        for (const [hinge, swing] of hasSwing(o) ? [[o.hinge, o.swing], [1 - o.hinge, o.swing], [o.hinge, flip(o.swing)], [1 - o.hinge, flip(o.swing)]] : [[o.hinge, o.swing]]) {
          const turned = (hinge !== o.hinge) * 0.1 + (swing !== o.swing) * 0.2;
          attempt(cost + turned, `${title(plan, o)} ${samePlace ? 'duvar boyunca kaydırıldı' : 'uygun bir duvara taşındı'}${width < o.width ? ` ve ${cm(width)} genişliğe indirildi` : ''}.`, (p) => {
            const q = openingOf(p, id);
            claim(p, q);
            Object.assign(q, { width, hinge, swing });
            if (q.sill + q.height > top) fitHeight(q, w.h);
            placeOnWall(p, q, w, t);
          });
        }
      }
      break; // bu duvarda sığan en geniş ölçü yeterli
    }
  }
}
const flip = (s) => (s === 'in' ? 'out' : 'in');

function fitHeight(o, wallH) {
  const top = r2(wallH - (o.kind === 'window' ? 0.2 : 0.1));
  o.height = r2(Math.min(o.height, top - (o.kind === 'window' ? 0.3 : 0)));
  o.sill = o.kind === 'window' ? r2(Math.min(o.sill, top - o.height)) : 0;
}

function tryRemove(ctx, id, cost) {
  const o = openingOf(ctx.plan, id);
  ctx.attempt(cost, `${title(ctx.plan, o)} silindi.`, (p) => removeOpening(p, openingOf(p, id)));
}

/** Açıklığı kaldırıp odasının eksiklerini motorun yeniden yerleştirmesini dener. */
function tryReplace(ctx, id, cost) {
  const o = openingOf(ctx.plan, id);
  ctx.attempt(cost, `${title(ctx.plan, o)} yeniden yerleştirildi.`, (p) => {
    p.openings = p.openings.filter((q) => q.id !== id);
    return addMissing(p, ctx.bearing, (q) => (o.entry ? q.o.entry : touches(q, o.roomId) && (q.o.kind === 'window') === (o.kind === 'window')),
      (k) => (o.entry ? k === 'entry' : k !== 'entry' && keyRooms(k).includes(o.roomId)));
  });
}

/** Kapıların menteşe ve açılış yönlerini tek tek ve birlikte çevirmeyi dener. */
function tryTurns(ctx, ids) {
  const n = ids.length * 2;
  for (let bits = 1; bits < 1 << n; bits++) {
    let cost = 0;
    const names = new Set();
    ids.forEach((id, i) => { const hb = (bits >> (2 * i)) & 1, sb = (bits >> (2 * i + 1)) & 1; cost += hb * 0.2 + sb * 0.4; if (hb || sb) names.add(title(ctx.plan, openingOf(ctx.plan, id))); });
    ctx.attempt(cost, `${[...names].join(' ve ')} için açılış yönü değiştirildi.`, (p) => ids.forEach((id, i) => {
      const o = openingOf(p, id), hb = (bits >> (2 * i)) & 1, sb = (bits >> (2 * i + 1)) & 1;
      if (!hb && !sb) return;
      claim(p, o);
      if (hb) o.hinge = 1 - o.hinge;
      if (sb) o.swing = flip(o.swing);
    }));
  }
}

/** Zaten dışarı açılan bir kapıyı giriş kapısı yapar. */
function tryPromote({ plan, attempt }) {
  for (const q of resolveAll(plan, deriveWalls(plan.rooms))) {
    if (q.o.kind !== 'door' || q.o.entry || !q.fits || (q.neg && q.pos) || isOutdoor(roomOf(plan, q.o.roomId))) continue;
    attempt(0.4, `${title(plan, q.o)} giriş kapısı yapıldı.`, (p) => {
      for (const o of p.openings) if (o.entry) { claim(p, o); o.entry = false; }
      const o = openingOf(p, q.o.id);
      claim(p, o); o.entry = true;
    });
  }
}

/* -------------------------------------------------------- bulgu türüne göre adaylar */

function fixOverlap({ plan, issue, attempt, prefer }) {
  const [A, B] = issue.rooms.map((id) => roomOf(plan, id));
  for (const [a, b] of [[A, B], [B, A]]) {
    const k = a.id === prefer ? 0.8 : 1;   // az önce üzerinde çalışılan oda öncelikle değişir
    const move = (dx, dy, extra = 0) => attempt((Math.hypot(dx, dy) + extra) * k, shiftNote(a.name, dx, dy), (p) => translate(p, new Set([a.id]), dx, dy), { rooms: true });
    move(r2(b.x - a.x - a.w), 0); move(r2(b.x + b.w - a.x), 0);
    move(0, r2(b.y - a.y - a.d)); move(0, r2(b.y + b.d - a.y));
    for (const [side, value, by] of [['E', b.x, a.x + a.w - b.x], ['W', b.x + b.w, b.x + b.w - a.x], ['S', b.y, a.y + a.d - b.y], ['N', b.y + b.d, b.y + b.d - a.y]]) {
      attempt((0.3 + by * 1.5) * k, `${a.name} ${SIDE_TR[side]} kenarından ${cm(by)} küçültüldü.`, (p) => { moveEdge(p.rooms, roomOf(p, a.id), side, r2(value), false); }, { rooms: true });
    }
    for (const s of nearbySpots(plan.rooms, new Set([a.id]))) move(s.dx, s.dy, 0.2);
  }
}

function fixGap({ plan, issue, attempt, prefer }) {
  const [A, B] = issue.rooms.map((id) => roomOf(plan, id));
  for (const [a, b] of [[A, B], [B, A]]) {
    const k = a.id === prefer ? 0.8 : 1;
    const gaps = [['E', b.x, b.x - a.x - a.w, 1, 0], ['W', b.x + b.w, a.x - b.x - b.w, -1, 0], ['S', b.y, b.y - a.y - a.d, 0, 1], ['N', b.y + b.d, a.y - b.y - b.d, 0, -1]];
    for (const [side, value, by, ux, uy] of gaps) {
      if (by < 0.005 || by > 0.36) continue;
      for (const linked of [false, true]) {
        attempt((by + (linked ? 0.1 : 0)) * k, `${a.name} ${SIDE_TR[side]} kenarından ${cm(by)} uzatılarak boşluk kapatıldı.`, (p) => { moveEdge(p.rooms, roomOf(p, a.id), side, r2(value), linked); }, { rooms: true });
      }
      const dx = r2(ux * by), dy = r2(uy * by);
      attempt((by + 0.2) * k, shiftNote(a.name, dx, dy), (p) => translate(p, new Set([a.id]), dx, dy), { rooms: true });
    }
  }
}

/** Odayı önerilen en küçük kenar ve alana ulaşana dek büyütür. */
function fixSize({ plan, issue, attempt }) {
  const id = issue.rooms[0], r0 = roomOf(plan, id), t = typeOf(r0);
  const enough = (p) => netArea(roomOf(p, id), deriveWalls(p.rooms)) >= t.minArea;
  const note = (p) => { const r = roomOf(p, id), f = (v) => v.toFixed(2).replace('.', ','); return `${r.name} ${f(r.w)} × ${f(r.d)} m ölçüsüne büyütüldü.`; };
  const grower = {
    edge: (p, side, by, linked) => {
      const r = roomOf(p, id), v = { E: r.x + r.w + by, W: r.x - by, S: r.y + r.d + by, N: r.y - by }[side];
      moveEdge(p.rooms, r, side, r2(v), linked);
    },
    strip: (p, axis, by) => { const r = roomOf(p, id); insertStrip(p, axis, axis === 'x' ? r.x + r.w / 2 : r.y + r.d / 2, by); },
  };
  const run = (grow) => (p) => {
    const r = () => roomOf(p, id);
    if (r().w < t.minSide) grow(p, 'x', r2(t.minSide - r().w));
    if (r().d < t.minSide) grow(p, 'y', r2(t.minSide - r().d));
  };
  for (const areaAxis of ['x', 'y']) {
    const complete = (grow) => (p) => {
      run(grow)(p);
      for (let i = 0; i < 80 && !enough(p); i++) grow(p, areaAxis, 0.05);
      return enough(p);
    };
    const growth = (() => { const p = clone(plan); if (complete(grower.strip)(p) === false) return 3; const r = roomOf(p, id); return r.w - r0.w + (r.d - r0.d); })();
    for (const sx of ['E', 'W']) for (const sy of ['S', 'N']) for (const linked of [false, true]) {
      attempt(growth + (linked ? 0.4 : 0), note, complete((p, axis, by) => grower.edge(p, axis === 'x' ? sx : sy, by, linked)), { rooms: true });
    }
    attempt(growth + 1.2, (p) => `${note(p)} Aynı hizadaki odalar da uyarlandı.`, complete(grower.strip), { rooms: true });
  }
}

function fixAccess(ctx) {
  const { plan, issue, attempt, bearing } = ctx, id = issue.rooms[0], room = roomOf(plan, id);
  for (const n of neighbours(plan, id)) {
    const other = roomOf(plan, n);
    attempt(linkCost(other, room) * 0.15, `${room.name} ile ${other.name} arasına ${isOutdoor(room) || isOutdoor(other) ? 'balkon kapısı' : 'geçiş'} eklendi.`, (p) => addLink(p, id, n));
  }
  if (issue.code !== 'unreachable') return;
  attempt(1.5, `${room.name} için eksik kapılar eklendi.`, (p) => addMissing(p, bearing, (q) => isPassable(q.o) && !q.o.entry, (k) => k.startsWith('d:')));
  // Yapıdan kopuk oda: kümesiyle birlikte en yakın uygun yere bitiştir
  const ids = cluster(plan.rooms, id);
  if (ids.size === plan.rooms.length) return;
  const name = ids.size > 1 ? `${room.name} ve bitişiğindeki ${ids.size - 1} oda` : room.name;
  for (const s of nearbySpots(plan.rooms, ids)) {
    const to = shiftNote(name, s.dx, s.dy);
    attempt(0.5 + s.dist * 0.5, to, (p) => translate(p, ids, s.dx, s.dy), { rooms: true });
    attempt(0.8 + s.dist * 0.5, `${to} Kapısı eklendi.`, (p) => { translate(p, ids, s.dx, s.dy); return addMissing(p, bearing, (q) => isPassable(q.o) && !q.o.entry, (k) => k.startsWith('d:') && keyRooms(k).some((r) => ids.has(r))); }, { rooms: true });
  }
}

const FIXERS = {
  overlap: fixOverlap,
  gap: fixGap,
  narrow: fixSize,
  small: fixSize,
  unreachable: fixAccess,
  'private-path': fixAccess,

  misfit(ctx) { const [id] = ctx.issue.openings; trySeats(ctx, id); tryReplace(ctx, id, 1.5); tryRemove(ctx, id, 2); },

  railing(ctx) {
    const [id] = ctx.issue.openings, o = openingOf(ctx.plan, id);
    const [q] = resolveAll({ rooms: ctx.plan.rooms, openings: [o] }, deriveWalls(ctx.plan.rooms));
    if (q.neg && q.pos) ctx.attempt(0.3, `${title(ctx.plan, o)} iki balkon arasında geçişe çevrildi.`, (p) => { const t = openingOf(p, id); claim(p, t); Object.assign(t, { kind: 'passage', sill: 0, height: 2.1 }); });
    tryRemove(ctx, id, 1);
  },

  tall(ctx) {
    const [id] = ctx.issue.openings, o = openingOf(ctx.plan, id);
    const [q] = resolveAll({ rooms: ctx.plan.rooms, openings: [o] }, deriveWalls(ctx.plan.rooms));
    ctx.attempt(0.3, `${title(ctx.plan, o)} tavan yüksekliğine uyduruldu.`, (p) => { const t = openingOf(p, id); claim(p, t); fitHeight(t, q.wall.h); });
  },

  void(ctx) {
    const [id] = ctx.issue.openings, o = openingOf(ctx.plan, id);
    if (o.kind === 'door' && !ctx.plan.openings.some((q) => q.entry)) ctx.attempt(0.2, `${title(ctx.plan, o)} giriş kapısı yapıldı.`, (p) => { const t = openingOf(p, id); claim(p, t); t.entry = true; });
    if (o.kind === 'glassDoor') {
      const room = roomOf(ctx.plan, o.roomId), w = typeOf(room).win;
      if (w) ctx.attempt(0.6, `${title(ctx.plan, o)} pencereye çevrildi.`, (p) => { const t = openingOf(p, id); Object.assign(t, { kind: 'window', sill: w.sill, height: w.h, key: undefined }); fitHeight(t, room.h); claim(p, t); });
    }
    tryRemove(ctx, id, 1);
  },

  'entry-inside'(ctx) {
    const [id] = ctx.issue.openings;
    tryPromote(ctx);
    ctx.attempt(0.5, 'Giriş kapısı dış duvara alındı; içerideki kapı normal kapı olarak kaldı.', (p) => {
      claim(p, openingOf(p, id));
      for (const o of p.openings) o.entry = false;
      return addMissing(p, ctx.bearing, (q) => q.o.entry, (k) => k === 'entry');
    });
    trySeats(ctx, id, 0.5);
  },

  'inner-window'(ctx) { const [id] = ctx.issue.openings; trySeats(ctx, id); tryRemove(ctx, id, 2.5); },

  'swing-wall'(ctx) {
    const [id] = ctx.issue.openings, o = openingOf(ctx.plan, id), target = roomOf(ctx.plan, ctx.issue.rooms[0]);
    tryTurns(ctx, [id]);
    for (let w = r2(o.width - 0.1); w >= MIN_WIDTH.door - 1e-6; w = r2(w - 0.1)) {
      ctx.attempt(0.5 + o.width - w, `${title(ctx.plan, o)} ${cm(w)} genişliğe indirildi.`, (p) => { const t = openingOf(p, id); claim(p, t); t.width = w; });
    }
    trySeats(ctx, id, 0.5);
    const axis = o.side === 'N' || o.side === 'S' ? 'y' : 'x', size = axis === 'y' ? target.d : target.w;
    const by = r2(o.width + 0.14 - size);
    ctx.attempt(2 + by, `${target.name} kapının açılabilmesi için ${cm(by)} genişletildi.`, (p) => insertStrip(p, axis, (axis === 'y' ? target.y : target.x) + size / 2, by), { rooms: true });
  },

  'opening-overlap'(ctx) { for (const id of ctx.issue.openings) { trySeats(ctx, id); tryRemove(ctx, id, openingOf(ctx.plan, id).entry ? 4 : 2); } },

  'swing-clash'(ctx) {
    tryTurns(ctx, ctx.issue.openings);
    for (const id of ctx.issue.openings) { trySeats(ctx, id, 0.3); tryReplace(ctx, id, 1.5); }
  },

  'no-entry'(ctx) {
    const { plan, attempt } = ctx;
    tryPromote(ctx);
    for (const o of plan.openings) if (o.entry) trySeats(ctx, o.id);
    attempt(0.9, (p) => `${roomOf(p, p.openings.find((o) => o.entry).roomId).name} dış duvarına giriş kapısı eklendi.`, (p) => {
      p.openings = p.openings.filter((o) => !o.entry);
      return addMissing(p, ctx.bearing, (q) => q.o.entry, (k) => k === 'entry');
    });
  },

  'wet-kitchen'(ctx) {
    const { plan, issue, attempt } = ctx, [id] = issue.openings;
    const [q] = resolveAll({ rooms: plan.rooms, openings: [openingOf(plan, id)] }, deriveWalls(plan.rooms));
    const wet = [q.neg, q.pos].map((r) => roomOf(plan, r)).find((r) => groupOf(r) !== 'kitchen');
    const key = doorKey(q.neg, q.pos);
    const drop = (p) => { p.openings = p.openings.filter((o) => o.id !== id); if (!p.suppressed.includes(key)) p.suppressed.push(key); };
    attempt(0.5, `${wet.name} ile mutfak arasındaki kapı kaldırıldı.`, drop);
    for (const n of neighbours(plan, wet.id)) {
      const other = roomOf(plan, n);
      if (groupOf(other) === 'kitchen') continue;
      attempt(0.8 + linkCost(other, wet) * 0.15, `${wet.name} kapısı mutfaktan ${other.name} tarafına alındı.`, (p) => { drop(p); return addLink(p, wet.id, n); });
    }
  },

  dark(ctx) {
    const { plan, issue, attempt, bearing } = ctx, id = issue.rooms[0], room = roomOf(plan, id);
    attempt(0.3, `${room.name} dış duvarına pencere eklendi.`, (p) => {
      // İç duvardaki pencere motoru engellemesin diye öneri sırasında kenara alınır
      const walls = deriveWalls(p.rooms);
      const own = new Set(resolveAll(p, walls).filter((q) => q.o.kind === 'window' && (q.o.roomId === id || touches(q, id))).map((q) => q.o));
      const kept = p.openings;
      p.openings = kept.filter((o) => !own.has(o));
      const ok = addMissing(p, bearing, (q) => q.o.kind === 'window' && q.o.roomId === id, (k) => k === windowKey(id));
      p.openings = [...kept, ...p.openings.filter((o) => !kept.includes(o))];
      return ok;
    });
    for (const o of plan.openings) if (o.kind === 'window' && o.roomId === id) trySeats(ctx, o.id, 0.5);
  },
};
