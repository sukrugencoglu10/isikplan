import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sunPosition, sunTimes, sunVector, skyIlluminance } from '../src/sun/solar.js';
import { analyzePlan, evaluateMoment, evaluateDay } from '../src/sun/daylight.js';
import { createStore, DEFAULT_SUN } from '../src/core/store.js';
import { emptyPlan, createRoom, createOpening } from '../src/core/model.js';

const IST = { ...DEFAULT_SUN };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≉ ${b}`);

/** 4×4 m tek oda, tek kenarda 2×1.5 m pencere. */
function box(side) {
  const p = emptyPlan();
  p.rooms.push(createRoom('salon', { id: 'a', x: 0, y: 0, w: 4, d: 4 }));
  p.openings.push(createOpening('window', { roomId: 'a', side, offset: 2, width: 2, height: 1.5, sill: 0.8 }));
  const s = createStore(p);
  return analyzePlan(s.plan, s.derived);
}

test('İstanbul güneş değerleri: gündönümü yüksekliği ve doğuş/batış', () => {
  const noon = (sun) => Math.max(...Array.from({ length: 200 }, (_, i) => sunPosition(sun, 11 + i / 50).altitude));
  near(noon({ ...IST, month: 6 }), 72.4, 0.4, 'yaz');
  near(noon({ ...IST, month: 12 }), 25.6, 0.4, 'kış');
  const t = sunTimes({ ...IST, month: 6 });
  near(t.rise, 5 + 32 / 60, 0.08); near(t.set, 20 + 39 / 60, 0.08);
  near(sunPosition({ ...IST, month: 3 }, 7.3).azimuth, 92, 4, 'ekinoksta doğudan doğar');
});

test('yönelim: plan üstü güneye dönünce kuzey vektörü tersine döner', () => {
  const s = { altitude: 0, azimuth: 180 };
  near(sunVector(s, 0)[2], 1, 1e-9);      // güneş planın altında
  near(sunVector(s, 180)[2], -1, 1e-9);   // güneş planın üstünde
  near(sunVector({ altitude: 0, azimuth: 90 }, 0)[0], 1, 1e-9);
});

test('güney penceresi öğlen güneş alır, kuzey penceresi almaz', () => {
  const sun = { ...IST, month: 12 };
  const S = evaluateMoment(box('S'), sun, 13).rooms.get('a'), N = evaluateMoment(box('N'), sun, 13).rooms.get('a');
  assert.ok(S.entering && S.litFrac > 0.1);
  assert.ok(!N.entering && N.litFrac === 0);
  assert.ok(S.typical > N.typical);
  const turned = evaluateMoment(box('N'), { ...sun, bearing: 180 }, 13).rooms.get('a');
  assert.ok(turned.entering, 'bina 180° dönünce üst cephe güneş alır');
});

test('doğu penceresi sabah, batı penceresi öğleden sonra güneş alır', () => {
  const sun = { ...IST, month: 3 };
  const at = (side, h) => evaluateMoment(box(side), sun, h).rooms.get('a').entering;
  assert.deepEqual([at('E', 9), at('E', 17), at('W', 9), at('W', 17)], [true, false, false, true]);
});

test('kış güneşi yaz güneşinden daha derine girer', () => {
  const g = box('S');
  const depth = (month) => { const { lit } = evaluateMoment(g, { ...IST, month }, 13.2).rooms.get('a'); const { nx, ny } = g.rooms[0]; let d = 0; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (lit[j * nx + i]) d = Math.max(d, ny - j); return d; };
  assert.ok(depth(12) > depth(3) && depth(3) > depth(6));
});

test('gün ışığı faktörü pencereden uzaklaştıkça düşer ve penceresiz oda karanlıktır', () => {
  const g = box('S').rooms[0], mid = g.nx >> 1;
  const col = [g.ny - 3, g.ny >> 1, 2].map((j) => g.df[j * g.nx + mid]);
  assert.ok(col[0] > col[1] && col[1] > col[2] && col[2] > 0);
  const p = emptyPlan(); p.rooms.push(createRoom('kiler', { id: 'a' }));
  const s = createStore(p);
  assert.equal(analyzePlan(s.plan, s.derived).rooms[0].avgDf, 0);
});

test('kapalı gökte doğrudan güneş yok; gece aydınlık sıfır', () => {
  assert.equal(skyIlluminance(40, 'overcast').direct, 0);
  assert.equal(skyIlluminance(-10, 'clear').diffuse, 0);
  const day = evaluateDay(box('S'), { ...IST, sky: 'overcast' }).rooms.get('a');
  assert.equal(day.sunHours, 0);
  assert.ok(day.mean > 0);
});
