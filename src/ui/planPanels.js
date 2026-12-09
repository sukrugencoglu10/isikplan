/** Plan modu panelleri: oda paleti ve listesi (sol), özellikler ve uyarılar (sağ). */
import { h, icon, button, numberField, toggle, swap, toast } from './dom.js';
import { ROOM_TYPES, OPENING_KINDS, SIDE_LABEL, MIN_ROOM, hasSwing, sideLine, typeOf } from '../core/model.js';
import { netArea } from '../core/walls.js';
import { planSummary } from '../core/validate.js';
import { fmtArea, fmtM } from '../editor2d/draw2d.js';
import * as act from '../core/actions.js';
import { fixIssue, fixAll, adviceFor, issueKey } from '../core/autofix.js';

/* ------------------------------------------------------------------- sol */
export function createPalette(store, editor) {
  const items = Object.entries(ROOM_TYPES).map(([type, t]) => {
    let drag = null, skipClick = false;
    return h('button', {
      type: 'button', class: 'pal', title: `${t.label} ekle (${fmtM(t.w)} × ${fmtM(t.d)} m). Çizime sürükleyebilirsiniz.`,
      onpointerdown: (e) => { drag = { x: e.clientX, y: e.clientY, on: false }; e.currentTarget.setPointerCapture(e.pointerId); },
      onpointermove: (e) => { if (!drag) return; if (!drag.on && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.on = true; if (drag.on) editor.dragNew(type, e, false); },
      onpointerup: (e) => { if (drag?.on) { editor.dragNew(type, e, true); skipClick = true; setTimeout(() => { skipClick = false; }, 0); } drag = null; },
      onpointercancel: () => { drag = null; },
      onclick: () => { if (!skipClick) act.addRoom(store, type); },
    }, h('i', { style: `background:${t.color}` }), t.label);
  });

  const typeSel = h('select', { data: { k: 'newtype' }, onchange: () => { const t = ROOM_TYPES[typeSel.value]; w.value = t.w; d.value = t.d; store.ui.drawType = typeSel.value; } }, typeOptions('yatak'));
  const num = (v, min, max) => h('input', { type: 'number', min: String(min), max: String(max), step: '0.05', value: String(v), required: true });
  const w = num(3.8, MIN_ROOM, 60), d = num(3.6, MIN_ROOM, 60), ht = num(2.7, 2, 6);
  store.ui.drawType = 'yatak';
  const form = h('form', { class: 'newroom', onsubmit: (e) => { e.preventDefault(); act.addRoom(store, typeSel.value, { w: w.valueAsNumber, d: d.valueAsNumber, h: ht.valueAsNumber }); } },
    h('label', { class: 'field wide' }, h('span', {}, 'Oda tipi'), typeSel),
    ...[['Genişlik', w], ['Derinlik', d], ['Tavan', ht]].map(([l, i]) => h('label', { class: 'field' }, h('span', {}, l), h('span', { class: 'unit', data: { u: 'm' } }, i))),
    h('button', { class: 'btn primary wide' }, icon('plus'), 'Bu ölçülerle ekle'));

  const list = h('ul', { class: 'roomlist' });
  const el = h('div', {},
    h('section', {}, h('h2', {}, 'Oda ekle'), h('p', { class: 'hint' }, 'Tıklayın, uygun yere eklensin; ya da çizime sürükleyin.'), h('div', { class: 'palette' }, items)),
    h('section', {}, h('h2', {}, 'Ölçü girerek ekle'), form),
    h('section', {}, h('h2', {}, 'Odalar'), list));

  function update() {
    const { issues, walls } = store.derived;
    swap(list, store.plan.rooms.map((r) => {
      const lvl = issues.find((i) => i.rooms.includes(r.id))?.level;
      return h('li', {}, h('button', { type: 'button', data: { k: `room-${r.id}` }, 'aria-current': store.selectedRoom?.id === r.id ? 'true' : null, onclick: () => store.select('room', r.id) },
        h('i', { style: `background:${typeOf(r).color}` }), h('span', {}, r.name), lvl && h('em', { class: `dot ${lvl}`, title: 'Uyarı var' }), h('small', {}, fmtArea(netArea(r, walls)))));
    }));
  }
  return { el, update };
}

const typeOptions = (sel) => Object.entries(ROOM_TYPES).map(([k, t]) => h('option', { value: k, selected: k === sel }, t.label));

/* ------------------------------------------------------------------- sağ */
export function createInspector(store) {
  const el = h('div', {});
  function update() {
    const room = store.selectedRoom, op = store.selectedOpening;
    swap(el, room ? roomCard(store, room) : op ? openingCard(store, op) : summaryCard(store), issuesCard(store));
  }
  return { el, update };
}

function roomCard(store, r) {
  const set = (patch) => act.updateRoom(store, r.id, patch);
  const ops = store.derived.openings.filter((p) => p.neg === r.id || p.pos === r.id || p.o.roomId === r.id);
  const manual = ops.some((p) => !p.o.auto) || store.plan.suppressed.some((k) => k.slice(2).split('|').includes(r.id));
  return h('section', {},
    h('h2', {}, 'Oda özellikleri'),
    h('div', { class: 'grid2' },
      h('label', { class: 'field wide' }, h('span', {}, 'Ad'), h('input', { type: 'text', value: r.name, maxlength: '40', data: { k: 'name' }, onchange: (e) => set({ name: e.target.value.trim() || typeOf(r).label }) })),
      h('label', { class: 'field wide' }, h('span', {}, 'Tip'), h('select', { data: { k: 'type' }, onchange: (e) => set({ type: e.target.value }) }, typeOptions(r.type))),
      numberField('Genişlik', r.w, { min: MIN_ROOM, max: 60 }, (v) => set({ w: v })),
      numberField('Derinlik', r.d, { min: MIN_ROOM, max: 60 }, (v) => set({ d: v })),
      numberField('Konum X', r.x, { min: -500, max: 500 }, (v) => set({ x: v })),
      numberField('Konum Y', r.y, { min: -500, max: 500 }, (v) => set({ y: v })),
      numberField('Tavan yüksekliği', r.h, { min: 2, max: 6 }, (v) => set({ h: v })),
      h('div', { class: 'stat' }, h('span', {}, 'Net alan'), h('b', {}, fmtArea(netArea(r, store.derived.walls))))),
    h('p', { class: 'hint' }, 'Genişlik ve derinlik duvar eksenlerine göredir.'),
    h('h3', {}, 'Kapı ve pencereler'),
    ops.length ? h('ul', { class: 'oplist' }, ops.map((p) => h('li', {}, h('button', { type: 'button', data: { k: `op-${p.o.id}` }, onclick: () => store.select('opening', p.o.id) },
      icon(p.o.kind, 16), h('span', {}, openingTitle(store, p, r.id)), h('small', {}, `${fmtM(p.o.width)} m`))))) : h('p', { class: 'hint' }, 'Bu odada henüz açıklık yok. Üstteki araçlardan ekleyin.'),
    manual && button('Bu odayı otomatiğe döndür', { onclick: () => act.releaseRoom(store, r.id), data: { k: 'release' } }, 'auto'),
    h('div', { class: 'row' }, button('Kopyala', { onclick: () => act.duplicateRoom(store, r.id) }, 'copy'), button('90° çevir', { onclick: () => act.rotateRoom(store, r.id) }, 'rotate'), button('Sil', { class: 'btn danger', onclick: () => act.deleteRoom(store, r.id) }, 'trash')));
}

function openingTitle(store, p, fromId) {
  if (p.o.entry) return 'Giriş kapısı';
  if (p.o.kind === 'window') return `Pencere, ${SIDE_LABEL[p.o.side].toLocaleLowerCase('tr')} duvar`;
  const other = store.derived.byId.get(p.neg === fromId ? p.pos : p.neg);
  return `${OPENING_KINDS[p.o.kind].label} → ${other?.name ?? 'dışarı'}`;
}

function openingCard(store, o) {
  const p = store.derived.openings.find((q) => q.o.id === o.id);
  if (!p) return null;
  const set = (patch) => act.updateOpening(store, o.id, patch);
  const room = store.derived.byId.get(o.roomId), len = sideLine(room, o.side).len;
  const A = store.derived.byId.get(p.neg), B = store.derived.byId.get(p.pos);
  return h('section', {},
    h('h2', {}, o.entry ? 'Giriş kapısı' : OPENING_KINDS[o.kind].label),
    h('p', { class: 'hint' }, [A?.name, B?.name].map((n) => n ?? 'Dışarı').join(' – '), o.auto ? h('span', { class: 'tag' }, 'otomatik') : h('span', { class: 'tag me' }, 'elle düzenlendi')),
    h('div', { class: 'grid2' },
      h('label', { class: 'field wide' }, h('span', {}, 'Tür'), h('select', {
        data: { k: 'kind' }, onchange: (e) => { const k = OPENING_KINDS[e.target.value]; set({ kind: e.target.value, sill: k.sill, height: Math.min(k.height, room.h - 0.1), entry: e.target.value === 'door' && o.entry }); },
      }, Object.entries(OPENING_KINDS).map(([k, t]) => h('option', { value: k, selected: k === o.kind }, t.label)))),
      numberField('Genişlik', o.width, { min: 0.4, max: 8 }, (v) => set({ width: v })),
      numberField('Yükseklik', o.height, { min: 0.3, max: 5 }, (v) => set({ height: v })),
      numberField('Köşeden (orta nokta)', o.offset, { min: 0, max: len }, (v) => set({ offset: v })),
      o.kind === 'window' && numberField('Parapet', o.sill, { min: 0, max: 4 }, (v) => set({ sill: v }))),
    hasSwing(o) && h('div', { class: 'row' }, button('Menteşeyi değiştir', { onclick: () => set({ hinge: o.hinge ? 0 : 1 }), title: 'Kısayol: F' }, 'hinge'), button('Açılış yönünü çevir', { onclick: () => set({ swing: o.swing === 'in' ? 'out' : 'in' }), title: 'Kısayol: G' }, 'swing')),
    o.kind === 'door' && (() => { const t = toggle('Giriş kapısı', (v) => set({ entry: v })); t.set(o.entry); return t.el; })(),
    h('div', { class: 'row' }, button('Çoğalt', { onclick: () => act.duplicateOpening(store, o.id) }, 'copy'), button('Sil', { class: 'btn danger', onclick: () => act.deleteOpening(store, o.id) }, 'trash')));
}

function summaryCard(store) {
  const s = planSummary(store.plan, store.derived.walls);
  const ops = store.plan.openings, n = (f) => ops.filter(f).length;
  const auto = toggle('Odalar değişince otomatik güncelle', (v) => store.edit((p) => { p.autoMode = v; }, { auto: v }), 'Elle düzenledikleriniz korunur.');
  auto.set(store.plan.autoMode);
  const link = toggle('Komşu duvarları birlikte taşı', (v) => store.setView({ linkWalls: v }), 'Boyut değişince bitişik oda uyum sağlar.');
  link.set(store.view.linkWalls);
  return h('section', {},
    h('h2', {}, 'Plan özeti'),
    h('dl', { class: 'sum' },
      h('div', {}, h('dt', {}, 'Net iç alan'), h('dd', {}, fmtArea(s.indoor))),
      h('div', {}, h('dt', {}, 'Balkon'), h('dd', {}, fmtArea(s.outdoor))),
      h('div', {}, h('dt', {}, 'Dış ölçü'), h('dd', {}, store.plan.rooms.length ? `${fmtM(s.w)} × ${fmtM(s.d)}` : '–')),
      h('div', {}, h('dt', {}, 'Kapı, geçiş / pencere'), h('dd', {}, `${n((o) => o.kind !== 'window')} / ${n((o) => o.kind === 'window')}`))),
    h('h3', {}, 'Otomatik kapı ve pencere'),
    auto.el,
    button('Hepsini yeniden yerleştir', { class: 'btn', onclick: () => store.resetOpenings(), title: 'Elle yapılan kapı/pencere değişikliklerini sıfırlar (geri alınabilir).' }, 'auto'),
    h('h3', {}, 'Düzenleme'), link.el);
}

/** Otomatik çözümü bulunamayan bulgular; plan değişince unutulur. */
let unsolved = { rev: -1, keys: new Set() };

function issuesCard(store) {
  const { issues, rev } = store.derived;
  const stuck = (i) => unsolved.rev === rev && unsolved.keys.has(issueKey(i));
  const giveUp = (list) => { const { rev: now } = store.derived; unsolved = { rev: now, keys: new Set([...(unsolved.rev === now ? unsolved.keys : []), ...list.map(issueKey)]) }; store.setUi({}); };
  const open = issues.filter((i) => !stuck(i));

  const fix = (i) => { const note = fixIssue(store, i); if (note) toast(`${note} Ctrl+Z ile geri alabilirsiniz.`); else giveUp([i]); };
  const all = () => {
    const { notes, left } = fixAll(store);
    if (notes.length) toast(`${notes.length} düzeltme yapıldı${left.length ? `; ${left.length} sorun elle düzenleme istiyor` : ', sorun kalmadı'}. Ctrl+Z ile geri alabilirsiniz.`);
    if (left.length) giveUp(left);
  };
  const go = (i) => (i.openings[0] ? store.select('opening', i.openings[0]) : i.rooms[0] && store.select('room', i.rooms[0]));

  return h('section', { class: 'issues' },
    h('h2', {}, 'Plan denetimi', issues.length ? h('span', { class: 'count' }, issues.length) : null),
    open.length > 1 && button('Tümünü otomatik düzelt', { class: 'btn primary fixall', data: { k: 'fix-all' }, onclick: all }, 'auto'),
    issues.length
      ? h('ul', {}, issues.map((i, n) => h('li', { class: i.level },
        h('button', { type: 'button', class: 'goto', data: { k: `issue-${n}` }, title: 'Çizimde göster', onclick: () => go(i) }, h('b', {}, i.level === 'error' ? 'Hata' : 'Uyarı'), i.msg),
        stuck(i)
          ? h('p', { class: 'nofix' }, h('b', {}, 'Otomatik çözüm yok. '), adviceFor(i))
          : button('Otomatik düzelt', { class: 'btn fix', data: { k: `fix-${n}` }, 'aria-label': `Otomatik düzelt: ${i.msg}`, onclick: () => fix(i) }, 'auto'))))
      : h('p', { class: 'ok' }, store.plan.rooms.length ? 'Çakışma ya da erişim sorunu yok.' : 'Denetlenecek oda yok.'));
}
