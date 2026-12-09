/**
 * Plan doğrulama: çakışma, erişim ve açıklık hataları.
 * Her bulgu: { level:'error'|'warn', code, msg, rooms:[id], openings:[id] }
 */
import { groupOf, typeOf, isOutdoor, isPassable, hasSwing, isGlazed, planBounds } from './model.js';
import { sectorOf, sectorsOverlap } from './swing.js';
import { netArea } from './walls.js';

const PRIVATE = new Set(['bed', 'wet', 'ensuite', 'store']);

export function validate(plan, walls, resolved) {
  const issues = [];
  const add = (level, code, msg, rooms = [], openings = []) => issues.push({ level, code, msg, rooms, openings });
  const { rooms } = plan;
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const nm = (id) => byId.get(id)?.name ?? 'Dışarı';
  if (!rooms.length) return issues;

  /* ---- odalar ---- */
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i], b = rooms[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
      if (ox > 0.01 && oy > 0.01) add('error', 'overlap', `${a.name} ile ${b.name} üst üste biniyor.`, [a.id, b.id]);
      else if ((ox > 0.3 && oy < -0.01 && oy > -0.35) || (oy > 0.3 && ox < -0.01 && ox > -0.35)) {
        add('warn', 'gap', `${a.name} ile ${b.name} arasında ${Math.round(-Math.min(ox, oy) * 100)} cm kullanılamaz boşluk var.`, [a.id, b.id]);
      }
    }
  }
  for (const r of rooms) {
    const t = typeOf(r), area = netArea(r, walls);
    if (Math.min(r.w, r.d) < t.minSide - 0.001) add('warn', 'narrow', `${r.name} çok dar (${Math.min(r.w, r.d).toFixed(2)} m; önerilen en az ${t.minSide} m).`, [r.id]);
    else if (area < t.minArea) add('warn', 'small', `${r.name} küçük: net ${area.toFixed(1)} m² (önerilen en az ${t.minArea} m²).`, [r.id]);
  }

  /* ---- açıklıklar ---- */
  for (const p of resolved) {
    const { o } = p, label = describe(p, nm);
    if (!p.fits) { add('error', 'misfit', `${label} duvara sığmıyor ya da duvar birleşimine denk geliyor.`, [o.roomId], [o.id]); continue; }
    if (p.wall.kind === 'railing') {
      if (o.kind !== 'passage') add('error', 'railing', `${label} balkon korkuluğuna yerleştirilmiş.`, [o.roomId], [o.id]);
      continue;
    }
    if (o.sill + o.height > p.wall.h - 0.02) add('error', 'tall', `${label} tavan yüksekliğini aşıyor.`, [o.roomId], [o.id]);
    const toVoid = p.neg === null || p.pos === null;
    if (isPassable(o) && toVoid && !o.entry) add('warn', 'void', `${label} dışarıda bir hacme açılmıyor. Giriş kapısı değilse silin.`, [o.roomId], [o.id]);
    if (o.entry && !toVoid) add('warn', 'entry-inside', `Giriş kapısı dış duvarda değil (${nm(p.neg)} – ${nm(p.pos)}).`, [o.roomId], [o.id]);
    if (o.kind === 'window' && p.wall.kind === 'interior') add('warn', 'inner-window', `${label} iç duvarda; gün ışığı almaz.`, [o.roomId], [o.id]);
    if (hasSwing(o)) {
      const target = byId.get(p.swingDir === 1 ? p.pos : p.neg);
      if (target) {
        const depth = p.orient === 'h' ? target.d : target.w;
        if (depth - 0.12 < o.width) add('warn', 'swing-wall', `${label} tam açılamıyor; ${target.name} bu yönde yalnızca ${depth.toFixed(2)} m.`, [target.id], [o.id]);
      }
    }
  }
  for (let i = 0; i < resolved.length; i++) {
    for (let j = i + 1; j < resolved.length; j++) {
      const a = resolved[i], b = resolved[j];
      if (a.orient === b.orient && Math.abs(a.c - b.c) < 0.006 && a.t0 < b.t1 - 0.005 && b.t0 < a.t1 - 0.005) {
        add('error', 'opening-overlap', `${describe(a, nm)} ile ${describe(b, nm)} çakışıyor.`, [], [a.o.id, b.o.id]);
      } else if (hasSwing(a.o) && hasSwing(b.o) && a.fits && b.fits && sectorsOverlap(sectorOf(a), sectorOf(b))) {
        add('warn', 'swing-clash', `${describe(a, nm)} ile ${describe(b, nm)} açılırken çarpışıyor.`, [], [a.o.id, b.o.id]);
      }
    }
  }

  /* ---- erişim ---- */
  const links = linkGraph(rooms, resolved);
  const entries = resolved.filter((p) => p.o.entry && p.fits);
  if (!entries.length) add('error', 'no-entry', 'Giriş kapısı yok. Kapı ekleyip "Giriş kapısı" olarak işaretleyin.');
  const start = entries[0]?.o.roomId ?? rooms.find((r) => !isOutdoor(r))?.id;
  const all = flood(links, start, () => true);
  // Mahrem odalardan geçmeden ulaşılabilenler
  const open = flood(links, start, (id) => !PRIVATE.has(groupOf(byId.get(id))));
  for (const r of rooms) {
    if (!all.has(r.id)) {
      const hasDoor = links.get(r.id).length > 0;
      add('error', 'unreachable', hasDoor ? `${r.name} girişten ulaşılamıyor.` : `${r.name} için kapı yok.`, [r.id]);
    } else if (!open.has(r.id) && !['ensuite', 'outdoor', 'store'].includes(groupOf(r))) {
      const via = links.get(r.id).map((l) => byId.get(l.to)).find((q) => PRIVATE.has(groupOf(q)));
      add('warn', 'private-path', `${r.name} odasına yalnızca ${via ? via.name : 'başka bir mahrem oda'} içinden geçiliyor.`, [r.id]);
    }
  }
  for (const p of resolved) {
    if (!isPassable(p.o) || !p.neg || !p.pos) continue;
    const g = [groupOf(byId.get(p.neg)), groupOf(byId.get(p.pos))];
    if (g.includes('kitchen') && (g.includes('wet') || g.includes('ensuite'))) add('warn', 'wet-kitchen', `${nm(p.neg)} ile ${nm(p.pos)} doğrudan birbirine açılıyor (hijyen).`, [], [p.o.id]);
  }

  /* ---- gün ışığı ---- */
  for (const r of rooms) {
    if (!typeOf(r).habitable) continue;
    const lit = resolved.some((p) => isGlazed(p.o) && p.fits && p.wall.kind === 'exterior' && (p.neg === r.id || p.pos === r.id));
    if (!lit) add('warn', 'dark', `${r.name} dış cepheden pencere almıyor.`, [r.id]);
  }

  /* ---- kopuk yapı ---- */
  if (rooms.length > 1) {
    const touching = new Map(rooms.map((r) => [r.id, []]));
    for (const w of walls) if (w.neg && w.pos) { touching.get(w.neg).push({ to: w.pos }); touching.get(w.pos).push({ to: w.neg }); }
    for (const r of rooms) {
      if (!touching.get(r.id).length && !issues.some((i) => i.code === 'overlap' && i.rooms.includes(r.id))) {
        const u = issues.find((i) => i.code === 'unreachable' && i.rooms[0] === r.id);
        if (u) u.msg = `${r.name} başka hiçbir odaya bitişik değil.`;
      }
    }
  }

  return issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
}

export function describe(p, nm) {
  const { o } = p;
  if (o.entry) return 'Giriş kapısı';
  const base = { door: 'kapısı', glassDoor: 'balkon kapısı', passage: 'geçişi', window: 'penceresi' }[o.kind];
  return `${nm(o.roomId)} ${base}`;
}

/** Oda → [{to, p}] bağlantı grafı (yalnızca içinden geçilebilen açıklıklar). */
export function linkGraph(rooms, resolved) {
  const g = new Map(rooms.map((r) => [r.id, []]));
  for (const p of resolved) {
    if (!isPassable(p.o) || !p.neg || !p.pos || !p.fits) continue;
    g.get(p.neg)?.push({ to: p.pos, p });
    g.get(p.pos)?.push({ to: p.neg, p });
  }
  return g;
}

function flood(links, start, canTransit) {
  const seen = new Set();
  if (!start) return seen;
  seen.add(start);
  const q = [start];
  while (q.length) {
    const id = q.shift();
    if (id !== start && !canTransit(id)) continue;
    for (const l of links.get(id) ?? []) if (!seen.has(l.to)) { seen.add(l.to); q.push(l.to); }
  }
  return seen;
}

/** Yürüyüş rotası: oda dizisi + aralarındaki açıklıklar. */
export function findRoute(rooms, resolved, fromId, toId) {
  const links = linkGraph(rooms, resolved);
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const dist = new Map([[fromId, 0]]), prev = new Map(), open = new Set([fromId]);
  while (open.size) {
    const id = [...open].reduce((m, k) => (dist.get(k) < dist.get(m) ? k : m));
    open.delete(id);
    if (id === toId) break;
    for (const l of links.get(id) ?? []) {
      const r = byId.get(l.to);
      const nd = dist.get(id) + 1 + (PRIVATE.has(groupOf(r)) ? 3 : 0);
      if (nd < (dist.get(l.to) ?? Infinity)) { dist.set(l.to, nd); prev.set(l.to, { from: id, p: l.p }); open.add(l.to); }
    }
  }
  if (!prev.has(toId)) return fromId === toId ? [] : null;
  const steps = [];
  for (let id = toId; id !== fromId; id = prev.get(id).from) steps.unshift({ p: prev.get(id).p, to: id });
  return steps;
}

export function planSummary(plan, walls) {
  const b = planBounds(plan.rooms);
  let indoor = 0, outdoor = 0;
  for (const r of plan.rooms) { const a = netArea(r, walls); if (isOutdoor(r)) outdoor += a; else indoor += a; }
  return { indoor, outdoor, w: b.w, d: b.d, count: plan.rooms.length };
}
