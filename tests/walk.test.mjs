import { test } from 'node:test';
import assert from 'node:assert/strict';
import { samplePlan } from '../src/core/sample.js';
import { createStore } from '../src/core/store.js';
import { createWalker } from '../src/scene3d/cameras.js';
import { linkGraph } from '../src/core/validate.js';
import { buildScene } from '../src/scene3d/meshBuilder.js';

function setup() {
  const s = createStore(samplePlan());
  s.resetOpenings();
  const { solids } = buildScene(s.plan, s.derived, { ceiling: true });
  const w = createWalker(s);
  w.spawn();
  return { s, w, solids };
}
const clearance = (solids, { x, z }) => Math.min(...solids.map(([x0, z0, x1, z1]) => Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1))));

test('gezinti girişte başlar', () => assert.equal(setup().w.currentRoom().id, 'antre'));

test('otomatik yürüyüş her odaya duvara girmeden, kapılardan geçerek ulaşır', () => {
  const { s, w, solids } = setup();
  for (const r of [...s.plan.rooms, ...[...s.plan.rooms].reverse()]) {
    const res = w.goTo(r.id);
    assert.notEqual(res, 'none', r.id);
    let n = 0;
    while (w.walking && n++ < 4000) { w.update(1 / 60, solids); assert.ok(clearance(solids, w.state) > 0.1, `${r.id} yolunda duvara girildi: ${w.state.x.toFixed(2)},${w.state.z.toFixed(2)}`); }
    assert.equal(w.currentRoom().id, r.id);
  }
});

test('klavyeyle yürürken duvardan geçilmez; oda yalnızca bir açıklıktan değişir', () => {
  const { s, w, solids } = setup();
  const graph = linkGraph(s.plan.rooms, s.derived.openings);
  for (const r of s.plan.rooms) for (let a = 0; a < 16; a++) {
    Object.assign(w.state, { x: r.x + r.w / 2, z: r.y + r.d / 2, yaw: (a / 16) * 2 * Math.PI, vx: 0, vz: 0 });
    w.keys.add('KeyW'); w.keys.add('ShiftLeft');
    let at = r.id;
    for (let i = 0; i < 240; i++) {
      w.update(1 / 30, solids);
      assert.ok(clearance(solids, w.state) > 0.2, `${r.id} yön ${a}`);
      const now = w.currentRoom()?.id;
      if (!now) break; // giriş kapısından dışarı çıktı
      if (now !== at) assert.ok(graph.get(at).some((l) => l.to === now), `${at} → ${now} arasında açıklık yok (yön ${a})`);
      at = now;
    }
  }
});
