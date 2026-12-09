/** Çizim alanının üzerindeki katmanlar: araç çubuğu, seçim çubuğu, gösterge, gezinti HUD'u. */
import { h, icon, button, segmented, swap } from './dom.js';
import { OPENING_KINDS, isPassable, hasSwing, planBounds, roomAt } from '../core/model.js';
import { netArea } from '../core/walls.js';
import { HEAT_MODES, rampGradient, heatField, sampleField, fmtLux } from '../sun/heatmap.js';
import { drawPlan, fmtArea } from '../editor2d/draw2d.js';
import { createCompass } from './compass.js';
import * as act from '../core/actions.js';

const TOOLS = [['select', 'Seç', 'V'], ['room', 'Oda çiz', 'R'], ['door', 'Kapı', 'K'], ['passage', 'Geçiş', 'B'], ['glassDoor', 'Balkon kapısı', 'L'], ['window', 'Pencere', 'P']];
const HINTS = {
  room: 'Çizim alanında sürükleyerek odayı çizin. Oda tipi soldaki formdan alınır.',
  door: 'Kapının geleceği duvara tıklayın.',
  passage: 'Geçiş boşluğunun geleceği duvara tıklayın.',
  glassDoor: 'Balkona bakan duvara tıklayın.',
  window: 'Pencerenin geleceği dış duvara tıklayın. Shift ile art arda ekleyin.',
};

export function createStage(root, store, sim, api) {
  /* ---- çizim araçları ---- */
  const toolBtns = TOOLS.map(([id, label, key]) => h('button', {
    type: 'button', 'aria-pressed': 'false', title: `${label} (${key})`, 'aria-label': label,
    onclick: () => store.setUi({ tool: id, selection: id === 'select' ? store.ui.selection : null }),
  }, icon(id), h('span', {}, label)));
  const tools = h('div', { class: 'tools', role: 'toolbar', 'aria-label': 'Çizim araçları' }, toolBtns);
  const toolHint = h('div', { class: 'toolhint' });

  /* ---- seçim çubuğu ---- */
  const selbar = h('div', { class: 'selbar', hidden: true });
  let selKey = '';
  const iconBtn = (ico, title, fn, cls = '') => h('button', { type: 'button', title, 'aria-label': title, class: cls, onclick: fn }, icon(ico));
  function selbarButtons() {
    const r = store.selectedRoom, o = store.selectedOpening;
    if (r) return [iconBtn('copy', 'Kopyala (Ctrl+D)', () => act.duplicateRoom(store, r.id)), iconBtn('rotate', '90° çevir (T)', () => act.rotateRoom(store, r.id)), iconBtn('trash', 'Sil (Delete)', () => act.deleteRoom(store, r.id), 'danger')];
    if (!o) return [];
    const cur = () => store.selectedOpening;
    const swing = hasSwing(o) ? [
      iconBtn('hinge', 'Menteşeyi değiştir (F)', () => act.updateOpening(store, o.id, { hinge: cur().hinge ? 0 : 1 })),
      iconBtn('swing', 'Açılış yönünü çevir (G)', () => act.updateOpening(store, o.id, { swing: cur().swing === 'in' ? 'out' : 'in' })),
    ] : [];
    return [...swing, iconBtn('trash', 'Sil (Delete)', () => act.deleteOpening(store, o.id), 'danger')];
  }
  function placeSelbar(rect) {
    if (!rect) { selbar.hidden = true; return; }
    const o = store.selectedOpening, key = `${store.ui.selection?.id}|${o && hasSwing(o)}`;
    if (key !== selKey) { selKey = key; selbar.replaceChildren(...selbarButtons()); }
    selbar.hidden = false;
    const y = rect.y > 130 ? rect.y - 50 : rect.y2 + 12;
    selbar.style.transform = `translate(${Math.round(rect.x)}px, ${Math.round(y)}px) translateX(-50%)`;
  }

  /* ---- yakınlaştırma, pusula ---- */
  const zoom = h('div', { class: 'zoom' }, iconBtn('plus', 'Yakınlaştır', () => api.zoom(1.25)), iconBtn('minus', 'Uzaklaştır', () => api.zoom(0.8)), iconBtn('fit', 'Plana sığdır', () => api.fit()));
  const compass = createCompass(store, 92);
  const compassBox = h('div', { class: 'compassbox', title: 'Bina yönelimi: halkayı döndürün' }, compass.el);

  /* ---- ısı haritası ---- */
  const surface = segmented('Görünüm', [['3d', '3B'], ['2d', 'Plan']], (v) => store.setView({ sunSurface: v }));
  const heat = segmented('Isı haritası', [['none', 'Kapalı'], ['lux', 'Anlık lux'], ['sun', 'Güneş saati'], ['df', 'Gün ışığı %']], (v) => store.setView({ heat: v }));
  const heatBar = h('div', { class: 'heatbar' }, surface.el, h('span', { class: 'cap' }, 'Isı haritası'), heat.el);
  const legend = h('div', { class: 'legend', hidden: true });
  const tip = h('div', { class: 'tip', hidden: true });

  function onHover(m) {
    const mode = store.view.heat;
    const r = m && store.ui.mode === 'sun' && mode !== 'none' ? roomAt(store.plan.rooms, m.x, m.y) : null;
    const g = r && sim.analysis.byId.get(r.id);
    if (!g) { tip.hidden = true; return; }
    const v = sampleField(g, heatField(mode, g, sim.moment, sim.day), m.x, m.y);
    tip.textContent = `${r.name}: ${HEAT_MODES[mode].format(v)}`;
    tip.hidden = false;
    tip.style.transform = `translate(${m.px + 14}px, ${m.py + 14}px)`;
  }

  /* ---- gezinti HUD'u ---- */
  const hudName = h('b', {}), hudInfo = h('span', {}), exits = h('div', { class: 'exits' });
  const mini = h('canvas', { width: 360, height: 280, class: 'mini', 'aria-label': 'Mini harita' });
  const hud = h('div', { class: 'hud', hidden: true },
    h('div', { class: 'hud-top' }, h('div', {}, hudName, hudInfo), button('Gezintiden çık', { onclick: () => api.setCamera('orbit') }, 'close')),
    h('div', { class: 'hud-bottom' }, h('div', {}, exits, h('p', {}, 'W A S D ile yürüyün, Shift ile hızlanın. Bakmak için sürükleyin ya da tıklayıp fareyi kilitleyin.')), mini));
  let hudKey = '';

  function onWalk(w) {
    const room = w.currentRoom(), { openings, byId, walls, rev } = store.derived, { sun, view } = store;
    const key = [room?.id, rev, sun.hour, sun.month, sun.bearing, sun.sky, sun.lat, view.doorsOpen].join('|');
    if (key !== hudKey) {
      hudKey = key;
      hudName.textContent = room ? room.name : 'Dışarı';
      const m = room && sim.moment.rooms.get(room.id);
      hudInfo.textContent = room ? `${fmtArea(netArea(room, walls))} · ${fmtLux(m.typical)} lux${m.entering ? ' · güneş giriyor' : ''}` : 'Binanın dışındasınız';
      swap(exits, room ? exitButtons(room, openings, byId) : button('İçeri dön', { onclick: () => api.setCamera('walk') }));
    }
    drawMini(w.state);
  }
  function exitButtons(room, openings, byId) {
    const links = new Map();
    for (const p of openings) {
      if (!isPassable(p.o) || !p.fits || !p.neg || !p.pos || (p.neg !== room.id && p.pos !== room.id)) continue;
      links.set(p.neg === room.id ? p.pos : p.neg, p);
    }
    return [...links].map(([id, p]) => h('button', { type: 'button', class: 'btn', title: OPENING_KINDS[p.o.kind].label, onclick: () => api.walkTo(id) }, icon(p.o.kind, 16), byId.get(id).name));
  }
  function drawMini(s) {
    const ctx = mini.getContext('2d'), b = planBounds(store.plan.rooms), k = Math.min(330 / b.w, 250 / b.d);
    const cam = { s: k, ox: 180 - ((b.x0 + b.x1) / 2) * k, oy: 140 - ((b.y0 + b.y1) / 2) * k };
    ctx.clearRect(0, 0, 360, 280);
    drawPlan(ctx, store.plan, store.derived, cam, { simple: true });
    const x = s.x * k + cam.ox, y = s.z * k + cam.oy, a = s.yaw - Math.PI / 2;
    ctx.fillStyle = 'rgba(11,110,143,.28)';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, 46, a - 0.55, a + 0.55); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#0b6e8f'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.stroke(); ctx.fill();
  }

  /* ---- boş plan ---- */
  const empty = h('div', { class: 'empty', hidden: true }, h('b', {}, 'Plan boş'), h('p', {}, 'Plan modunda soldaki listeden bir oda ekleyin ya da hazır daireyle başlayın.'),
    button('Örnek planı yükle', { class: 'btn primary', onclick: () => api.loadSample() }));

  root.append(tools, toolHint, selbar, zoom, compassBox, heatBar, legend, tip, hud, empty);

  function update() {
    const { ui, view, plan } = store, editing = ui.mode === 'plan';
    const has3d = ui.mode === '3d' || (ui.mode === 'sun' && view.sunSurface === '3d'), walk = has3d && view.camera === 'walk';
    tools.hidden = !editing;
    toolHint.hidden = !editing || ui.tool === 'select';
    toolHint.textContent = HINTS[ui.tool] ?? '';
    TOOLS.forEach(([id], i) => toolBtns[i].setAttribute('aria-pressed', String(ui.tool === id)));
    if (!editing) selbar.hidden = true;
    zoom.hidden = walk; compassBox.hidden = has3d;
    heatBar.hidden = ui.mode !== 'sun' || walk;
    surface.set(view.sunSurface); heat.set(view.heat);
    hud.hidden = !walk;
    if (!walk) hudKey = '';
    const hm = ui.mode === 'sun' && !walk && HEAT_MODES[view.heat];
    legend.hidden = !hm;
    if (hm) legend.replaceChildren(h('span', {}, hm.label), h('div', { class: 'ramp', style: `background:${rampGradient()}` }), h('div', { class: 'rt' }, hm.ticks.map(([v, t]) => h('i', { style: `left:${hm.norm(v) * 100}%` }, t))));
    else tip.hidden = true;
    empty.hidden = plan.rooms.length > 0;
    compass.update();
  }
  return { update, onHover, onWalk, placeSelbar, tick: compass.update };
}
