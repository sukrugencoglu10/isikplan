import { test } from 'node:test';
import assert from 'node:assert/strict';
import { samplePlan } from '../src/core/sample.js';
import { createStore } from '../src/core/store.js';
import { emptyPlan, createRoom, ROOM_TYPES, sanitizePlan } from '../src/core/model.js';
import { deriveWalls } from '../src/core/walls.js';
import { runAuto } from '../src/core/autoOpenings.js';
import { findRoute, linkGraph } from '../src/core/validate.js';
import * as act from '../src/core/actions.js';
import { buildScene, STRIDE } from '../src/scene3d/meshBuilder.js';
import { analyzePlan } from '../src/sun/daylight.js';

const sampleStore = () => { const s = createStore(samplePlan()); s.resetOpenings(); return s; };
const planOf = (...rooms) => { const p = emptyPlan(); for (const [id, type, x, y, w, d] of rooms) p.rooms.push(createRoom(type, { id, name: id, x, y, w, d })); return p; };
const linked = (s, a, b) => linkGraph(s.plan.rooms, s.derived.openings).get(a).some((l) => l.to === b);

test('bitişik iki oda tek iç duvar ve doğru dış duvarlar üretir', () => {
  const walls = deriveWalls(planOf(['a', 'salon', 0, 0, 4, 3], ['b', 'yatak', 4, 0, 3, 3]).rooms);
  const inner = walls.filter((w) => w.kind === 'interior');
  assert.equal(inner.length, 1);
  assert.deepEqual([inner[0].orient, inner[0].c, inner[0].a, inner[0].b, inner[0].neg, inner[0].pos], ['v', 4, 0, 3, 'a', 'b']);
  assert.equal(walls.filter((w) => w.kind === 'exterior').reduce((s, w) => s + w.len, 0), 20);
});

test('örnek plan hatasız ve her oda girişten erişilebilir', () => {
  const s = sampleStore();
  assert.deepEqual(s.derived.issues, []);
  assert.equal(s.plan.openings.filter((o) => o.entry).length, 1);
  for (const r of s.plan.rooms) if (r.id !== 'antre') assert.ok(findRoute(s.plan.rooms, s.derived.openings, 'antre', r.id)?.length, r.id);
});

test('erişim kuralları: ebeveyn banyosu yatak odasından, banyo koridor/antreden, balkon salondan', () => {
  const s = sampleStore();
  assert.ok(linked(s, 'ebanyo', 'yatak'));
  assert.ok(!linked(s, 'ebanyo', 'antre'));
  assert.ok(linked(s, 'banyo', 'antre') || linked(s, 'banyo', 'koridor'));
  assert.ok(linked(s, 'balkon', 'salon'));
  assert.ok(!linked(s, 'mutfak', 'calisma'));
});

test('yaşam alanları pencere alır, iç mekândaki kiler almaz', () => {
  const s = sampleStore();
  for (const id of ['salon', 'yatak', 'cocuk', 'calisma', 'mutfak']) assert.ok(s.plan.openings.some((o) => o.kind === 'window' && o.roomId === id), id);
  assert.ok(!s.plan.openings.some((o) => o.kind === 'window' && o.roomId === 'kiler'));
});

test('elle taşınan kapı, oda değişince korunur; silinen kapı geri gelmez', () => {
  const s = sampleStore();
  const door = s.plan.openings.find((o) => o.roomId === 'calisma' && o.kind === 'door');
  act.updateOpening(s, door.id, { offset: 0.75 });
  const pantry = s.plan.openings.find((o) => o.roomId === 'kiler');
  act.deleteOpening(s, pantry.id);
  assert.ok(s.derived.issues.some((i) => i.code === 'unreachable' && i.rooms.includes('kiler')));
  act.updateRoom(s, 'balkon', { d: 1.8 });
  assert.equal(s.plan.openings.find((o) => o.id === door.id)?.offset, 0.75);
  assert.ok(!linked(s, 'kiler', 'koridor'));
  act.releaseRoom(s, 'kiler');
  assert.ok(linked(s, 'kiler', 'koridor'));
});

test('çakışma ve hatalı açıklıklar raporlanır', () => {
  const s = sampleStore();
  act.updateRoom(s, 'calisma', { x: 7.5 });
  assert.ok(s.derived.issues.some((i) => i.code === 'overlap'));
  s.undo();
  assert.deepEqual(s.derived.issues, []);
  const w = s.plan.openings.find((o) => o.roomId === 'calisma' && o.kind === 'window');
  act.updateOpening(s, w.id, { width: 6 });
  assert.ok(s.derived.issues.some((i) => i.code === 'misfit'));
  s.undo();
  const entry = s.plan.openings.find((o) => o.entry);
  act.deleteOpening(s, entry.id);
  assert.ok(s.derived.issues.some((i) => i.code === 'no-entry'));
});

test('ortak duvar taşınınca komşu oda uyum sağlar, boşluk oluşmaz', () => {
  const s = sampleStore();
  act.updateRoom(s, 'salon', { w: 5.8 });
  const m = s.plan.rooms.find((r) => r.id === 'mutfak');
  assert.deepEqual([m.x, m.w], [5.8, 2.4]);
  assert.ok(!s.derived.issues.some((i) => i.code === 'overlap' || i.code === 'gap'));
});

test('JSON dışa/içe aktarma planı korur, bozuk girdi reddedilir', () => {
  const s = sampleStore(), json = s.exportJson(), t = createStore();
  t.importJson(json);
  assert.deepEqual(JSON.parse(JSON.stringify(t.plan)), JSON.parse(JSON.stringify(s.plan)));
  assert.throws(() => t.importJson('{'), /JSON/);
  assert.throws(() => t.importJson('{"x":1}'), /rooms/);
  const p = sanitizePlan({ rooms: [{ type: '__proto__', w: 'abc', d: -5, x: null }], openings: [{ kind: 'door', roomId: 'yok', side: 'N' }] });
  assert.equal(p.rooms[0].type, 'salon');
  assert.ok(p.rooms[0].w > 0 && p.rooms[0].d > 0 && p.openings.length === 0);
});

test('rastgele planlarda motor çökmez; otomatik açıklıklar duvara sığar ve çakışmaz', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const types = Object.keys(ROOM_TYPES);
  for (let k = 0; k < 120; k++) {
    const s = createStore();
    const n = 1 + Math.floor(rnd() * 9);
    for (let i = 0; i < n; i++) act.addRoom(s, types[Math.floor(rnd() * types.length)], { w: 0.8 + Math.round(rnd() * 100) / 20, d: 0.8 + Math.round(rnd() * 100) / 20 });
    s.plan.openings = runAuto(s.plan, Math.floor(rnd() * 360));
    s.edit(() => {});
    assert.ok(!s.derived.issues.some((i) => ['overlap', 'misfit', 'opening-overlap', 'tall', 'railing'].includes(i.code)), `plan ${k}: ${JSON.stringify(s.derived.issues)}`);
    const scene = buildScene(s.plan, s.derived, { cut: 1.2 });
    for (const m of ['visible', 'glass', 'shadow']) { assert.equal(scene[m].length % STRIDE, 0); assert.ok(scene[m].every(Number.isFinite)); }
    if (k % 12 === 0) for (const g of analyzePlan(s.plan, s.derived).rooms) assert.ok(g.df.every((v) => v >= 0 && v <= 1.05));
  }
});

test('boş planda türetme ve sahne üretimi güvenli', () => {
  const s = createStore();
  assert.deepEqual(s.derived.issues, []);
  assert.equal(buildScene(s.plan, s.derived).visible.length, 0);
});
