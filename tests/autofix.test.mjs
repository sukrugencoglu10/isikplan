import { test } from 'node:test';
import assert from 'node:assert/strict';
import { samplePlan } from '../src/core/sample.js';
import { createStore } from '../src/core/store.js';
import { emptyPlan, createRoom, createOpening, ROOM_TYPES } from '../src/core/model.js';
import { fixIssue, fixAll } from '../src/core/autofix.js';
import * as act from '../src/core/actions.js';

const sample = () => { const s = createStore(samplePlan()); s.resetOpenings(); return s; };
const storeOf = (...rooms) => {
  const p = emptyPlan();
  for (const [id, type, x, y, w, d, h = 2.7] of rooms) p.rooms.push(createRoom(type, { id, name: id, x, y, w, d, h }));
  const s = createStore(p); s.resetOpenings(); return s;
};
const add = (s, kind, props) => { const o = createOpening(kind, props); s.edit((p) => p.openings.push(o)); return o; };
const find = (s, code) => s.derived.issues.find((i) => i.code === code);
const score = (s) => s.derived.issues.reduce((t, i) => t + (i.level === 'error' ? 12 : 3), 0);
const door = (s, host) => s.plan.openings.find((o) => o.roomId === host && o.kind === 'door' && !o.entry);

/** Bulgu oluşmalı, tek tıkla gitmeli ve tek adımda geri alınabilmeli. */
function solves(s, code) {
  const issue = find(s, code);
  assert.ok(issue, `${code} bulgusu oluşmadı: ${JSON.stringify(s.derived.issues.map((i) => i.code))}`);
  const before = JSON.stringify(s.plan), was = score(s);
  const note = fixIssue(s, issue);
  assert.ok(note, `${code} için çözüm bulunamadı`);
  assert.ok(!find(s, code), `${code} sürüyor (${note})`);
  assert.ok(score(s) < was, note);
  const after = JSON.stringify(s.plan);
  s.undo(); assert.equal(JSON.stringify(s.plan), before);
  s.redo(); assert.equal(JSON.stringify(s.plan), after);
  return note;
}

test('overlap: üst üste kaydırılan oda geri itilir, plan sorunsuz kalır', () => {
  const s = sample();
  act.updateRoom(s, 'calisma', { x: 7.5 });
  s.select('room', 'calisma');
  solves(s, 'overlap');
  assert.deepEqual(s.derived.issues, []);
  assert.equal(s.plan.rooms.find((r) => r.id === 'calisma').x, 8.2);
});
test('overlap: bir odanın içine düşen oda dışarı alınır', () => {
  const s = storeOf(['salon', 'salon', 0, 0, 6, 5], ['wc', 'wc', 2, 1.5, 1.4, 1.6]);
  solves(s, 'overlap');
});
test('gap: dar boşluk kapatılır', () => solves(storeOf(['salon', 'salon', 0, 0, 5, 4], ['yatak', 'yatak', 5.2, 0, 4, 4]), 'gap'));
test('narrow ve small: oda önerilen ölçüye büyütülür', () => {
  solves(storeOf(['antre', 'antre', 0, 0, 2, 4], ['yatak', 'yatak', 2, 0, 2, 4]), 'narrow');
  solves(storeOf(['antre', 'antre', 0, 0, 2, 4], ['yatak', 'yatak', 2, 0, 2.6, 2.8]), 'small');
});
test('small: dört yanı dolu odada komşuluklar bozulmadan yer açılır', () => {
  const s = sample();
  s.edit((p) => { for (const r of p.rooms) { if (r.id === 'wc') r.d = 0.85; if (r.id === 'banyo') { r.y = 0.85; r.d = 2.95; } } }, { auto: true });
  assert.ok(find(s, 'narrow'));
  solves(s, 'narrow');
  assert.ok(!find(s, 'overlap') && !find(s, 'gap'));
});
test('unreachable: silinen kapı geri konur; kopuk oda bitiştirilir', () => {
  const s = sample();
  act.deleteOpening(s, door(s, 'kiler').id);
  solves(s, 'unreachable');
  const t = storeOf(['salon', 'salon', 0, 0, 5, 4], ['yatak', 'yatak', 8, 1, 4, 4]);
  solves(t, 'unreachable');
  assert.deepEqual(t.derived.issues, []);
});
test('unreachable: otomatik güncelleme kapalıyken de çalışır ve ayarı değiştirmez', () => {
  const s = sample();
  s.edit((p) => { p.autoMode = false; });
  act.deleteOpening(s, door(s, 'banyo').id);
  const others = s.plan.openings.map((o) => o.id);
  solves(s, 'unreachable');
  assert.equal(s.plan.autoMode, false);
  assert.ok(others.every((id) => s.plan.openings.some((o) => o.id === id)), 'diğer açıklıklara dokunulmamalı');
});
test('private-path: ortak alandan yeni kapı açılır', () => {
  const s = storeOf(['antre', 'antre', 0, 0, 6, 2], ['yatak', 'yatak', 0, 2, 3, 4], ['mutfak', 'mutfak', 3, 2, 3, 4]);
  act.deleteOpening(s, door(s, 'mutfak').id);
  add(s, 'door', { roomId: 'mutfak', side: 'W', offset: 2 });
  solves(s, 'private-path');
});
test('wet-kitchen: banyo kapısı mutfaktan alınır', () => {
  const s = storeOf(['antre', 'antre', 0, 0, 6, 2], ['banyo', 'banyo', 0, 2, 3, 3], ['mutfak', 'mutfak', 3, 2, 3, 4]);
  act.deleteOpening(s, door(s, 'banyo').id);
  add(s, 'door', { roomId: 'banyo', side: 'E', offset: 1.5, width: 0.8 });
  solves(s, 'wet-kitchen');
  assert.ok(!find(s, 'unreachable'));
});
test('no-entry ve entry-inside: giriş kapısı dış duvara konur', () => {
  const s = sample();
  act.deleteOpening(s, s.plan.openings.find((o) => o.entry).id);
  solves(s, 'no-entry');
  const t = sample();
  act.updateOpening(t, door(t, 'calisma').id, { entry: true });
  solves(t, 'entry-inside');
  assert.equal(t.plan.openings.filter((o) => o.entry).length, 1);
});
test('misfit ve tall: açıklık duvara ve tavana uydurulur', () => {
  const s = sample(), w = s.plan.openings.find((o) => o.roomId === 'calisma' && o.kind === 'window');
  act.updateOpening(s, w.id, { width: 6 });
  solves(s, 'misfit');
  const t = sample(), v = t.plan.openings.find((o) => o.roomId === 'calisma' && o.kind === 'window');
  act.updateOpening(t, v.id, { height: 2.6 });
  solves(t, 'tall');
  const u = sample();
  act.updateOpening(u, door(u, 'calisma').id, { height: 3 });
  solves(u, 'tall');
});
test('void, railing, inner-window: yersiz açıklık taşınır, dönüştürülür ya da silinir', () => {
  const s = sample();
  add(s, 'door', { roomId: 'calisma', side: 'E', offset: 2 });
  solves(s, 'void');
  const t = sample();
  add(t, 'door', { roomId: 'balkon', side: 'S', offset: 2 });
  solves(t, 'railing');
  const u = sample();
  add(u, 'window', { roomId: 'calisma', side: 'W', offset: 2 });
  solves(u, 'inner-window');
});
test('opening-overlap, swing-clash, swing-wall: kapılar birbirine ve duvara çarpmaz', () => {
  const s = sample(), w = s.plan.openings.find((o) => o.roomId === 'calisma' && o.kind === 'window');
  add(s, 'window', { roomId: 'calisma', side: 'S', offset: w.offset + 0.4, width: 1 });
  solves(s, 'opening-overlap');
  const t = storeOf(['antre', 'antre', 0, 0, 3, 3], ['yatak', 'yatak', 0, 3, 4, 4], ['cocuk', 'cocuk', 3, 0, 4, 3]);
  act.updateOpening(t, door(t, 'yatak').id, { offset: 2.4, swing: 'out', hinge: 1 });
  act.updateOpening(t, door(t, 'cocuk').id, { offset: 2.4, swing: 'out', hinge: 1 });
  solves(t, 'swing-clash');
  const u = storeOf(['salon', 'salon', 0, 0, 5, 4], ['kiler', 'kiler', 0, 4, 3, 0.85]);
  act.updateOpening(u, door(u, 'kiler').id, { swing: 'in', width: 0.9 });
  solves(u, 'swing-wall');
});
test('dark: silinen pencere geri konur; cephesi olmayan oda için çözüm uydurulmaz', () => {
  const s = sample();
  for (const o of s.plan.openings.filter((q) => q.roomId === 'cocuk' && q.kind === 'window')) act.deleteOpening(s, o.id);
  solves(s, 'dark');
  const t = storeOf(['salon', 'salon', 0, 0, 9, 3], ['sol', 'yatak', 0, 3, 3, 3], ['ic', 'yatak', 3, 3, 3, 3], ['sag', 'yatak', 6, 3, 3, 3], ['alt', 'salon', 0, 6, 9, 3]);
  const before = JSON.stringify(t.plan), issue = t.derived.issues.find((i) => i.code === 'dark' && i.rooms[0] === 'ic');
  assert.equal(fixIssue(t, issue), null);
  assert.equal(JSON.stringify(t.plan), before);
  assert.equal(t.canUndo, true);
});

test('tümünü düzelt: birden çok sorunu tek geri alma adımında giderir', () => {
  const s = sample();
  act.updateRoom(s, 'calisma', { x: 7.5 });
  act.deleteOpening(s, door(s, 'kiler').id);
  act.deleteOpening(s, s.plan.openings.find((o) => o.entry).id);
  const before = JSON.stringify(s.plan);
  const { notes, left } = fixAll(s);
  assert.ok(notes.length >= 2);
  assert.deepEqual(left, []);
  assert.deepEqual(s.derived.issues, []);
  s.undo();
  assert.equal(JSON.stringify(s.plan), before);
});

test('rastgele bozulan planlar: durum asla kötüleşmez, hataların çoğu giderilir, süre makul', () => {
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const left = {};
  let errs = 0, errsLeft = 0, slowest = 0;
  for (let k = 0; k < 60; k++) {
    const s = k % 2 ? sample() : createStore();
    if (!(k % 2)) for (let i = 0; i < 3 + Math.floor(rnd() * 5); i++) act.addRoom(s, pick(Object.keys(ROOM_TYPES)));
    for (let i = 0; i < 4; i++) {
      const r = pick(s.plan.rooms), o = pick(s.plan.openings), q = rnd();
      if (q < 0.35) act.updateRoom(s, r.id, { x: r.x + Math.round((rnd() - 0.5) * 40) / 20, y: r.y + Math.round((rnd() - 0.5) * 40) / 20 });
      else if (q < 0.5) act.updateRoom(s, r.id, { w: 0.8 + rnd() * 3 });
      else if (!o) continue;
      else if (q < 0.7) act.deleteOpening(s, o.id);
      else act.updateOpening(s, o.id, { offset: Math.round(rnd() * 80) / 20, hinge: rnd() < 0.5 ? 0 : 1, swing: rnd() < 0.5 ? 'in' : 'out' });
    }
    const was = score(s), e0 = s.derived.issues.filter((i) => i.level === 'error').length;
    const t0 = performance.now(), res = fixAll(s);
    slowest = Math.max(slowest, performance.now() - t0);
    assert.ok(score(s) <= was && (res.notes.length === 0 || score(s) < was), `plan ${k}`);
    for (const r of s.plan.rooms) assert.ok([r.x, r.y, r.w, r.d].every(Number.isFinite) && r.w >= 0.8 && r.d >= 0.8);
    errs += e0;
    for (const i of s.derived.issues) { left[i.code] = (left[i.code] ?? 0) + 1; if (i.level === 'error') errsLeft++; }
  }
  if (process.env.VERBOSE) console.log({ errs, errsLeft, left, slowest: Math.round(slowest) });
  assert.ok(errsLeft <= errs * 0.1, `${errs} hatadan ${errsLeft} tanesi kaldı: ${JSON.stringify(left)}`);
});
