/** Uygulama girişi: modülleri birbirine bağlar, modları ve kısayolları yönetir. */
import { createStore } from './core/store.js';
import { samplePlan } from './core/sample.js';
import { emptyPlan, r2 } from './core/model.js';
import { runAuto } from './core/autoOpenings.js';
import * as act from './core/actions.js';
import { createSimulation } from './sun/simulation.js';
import { createEditor2D } from './editor2d/editor2d.js';
import { renderPlanImage } from './editor2d/draw2d.js';
import { createView3D } from './scene3d/view3d.js';
import { h, icon, button, toast, download, fileSlug } from './ui/dom.js';
import { createPalette, createInspector } from './ui/planPanels.js';
import { createViewPanel, createSunPanel } from './ui/viewPanels.js';
import { createReport } from './ui/report.js';
import { createTimeline } from './ui/timeline.js';
import { createStage } from './ui/stage.js';

const $ = (id) => document.getElementById(id);
const app = $('app'), c2d = $('c2d'), c3d = $('c3d');

const freshSample = () => { const p = samplePlan(); p.openings = runAuto(p, 0); return p; };
const store = createStore(freshSample());
store.restore();
const sim = createSimulation(store);

/* ------------------------------------------------------------- görünümler */
const is3D = () => store.ui.mode === '3d' || (store.ui.mode === 'sun' && store.view.sunSurface === '3d');
const api = {
  setCamera(mode) { if (store.plan.rooms.length) view3d?.setCamera(mode); },
  walkTo(id) {
    if (store.view.camera !== 'walk') api.setCamera('walk');
    if (view3d?.goTo(id) === 'none') toast('Bu odaya kapılardan ulaşılamıyor; doğrudan içine geçildi.', 'warn');
  },
  preset: (n) => view3d?.preset(n),
  zoom: (f) => (is3D() ? view3d?.zoom(1 / f) : editor.zoom(f)),
  fit: () => (is3D() ? view3d?.preset('iso') : editor.fit()),
  loadSample() { store.replacePlan(freshSample()); editor.fit(); },
};
let stage;
const editor = createEditor2D(c2d, store, { getHeat: () => sim.heat, onHover: (m) => stage?.onHover(m), onOverlay: (r) => stage?.placeSelbar(r) });
const view3d = createView3D(c3d, $('labels'), store, sim, { onWalk: (w) => stage?.onWalk(w), onExitWalk: () => api.setCamera('orbit') });
stage = createStage($('overlays'), store, sim, api);

const timeline = createTimeline(store);
$('stage').append(timeline.el);
const panels = {
  plan: { left: createPalette(store, editor), right: createInspector(store) },
  '3d': { left: createViewPanel(store, api), right: null },
  sun: { left: createSunPanel(store), right: createReport(store, sim) },
};

/* ------------------------------------------------------------- üst çubuk */
const MODES = [['plan', 'Plan'], ['3d', '3B model'], ['sun', 'Gün ışığı']];
const modeBtns = MODES.map(([id, label]) => h('button', { type: 'button', onclick: () => setMode(id) }, label));
$('modes').append(...modeBtns);
const undoBtn = h('button', { type: 'button', class: 'btn ghost', title: 'Geri al (Ctrl+Z)', 'aria-label': 'Geri al', onclick: () => store.undo() }, icon('undo'));
const redoBtn = h('button', { type: 'button', class: 'btn ghost', title: 'Yinele (Ctrl+Y)', 'aria-label': 'Yinele', onclick: () => store.redo() }, icon('redo'));
const filePick = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => { openFile(filePick.files[0]); filePick.value = ''; } });
const menu = h('details', { class: 'menu' }, h('summary', { class: 'btn' }, icon('file'), 'Dosya'),
  h('div', { onclick: () => { menu.open = false; } },
    button('Yeni boş plan', { onclick: () => { store.replacePlan(emptyPlan()); editor.fit(); toast('Boş plan açıldı. Ctrl+Z ile geri dönebilirsiniz.'); } }),
    button('Örnek planı yükle', { onclick: () => api.loadSample() }),
    button('JSON aç…', { onclick: () => filePick.click() }),
    button('JSON olarak kaydet', { onclick: saveJson }),
    button('Planı PNG olarak indir', { onclick: savePlanPng }),
    view3d && button('3B görüntüyü PNG olarak indir', { onclick: save3dPng })));
document.addEventListener('pointerdown', (e) => { if (!menu.contains(e.target)) menu.open = false; });
$('top-actions').append(undoBtn, redoBtn, menu, filePick);
const nameInput = $('plan-name');
nameInput.addEventListener('change', () => store.edit((p) => { p.name = nameInput.value.trim() || 'Adsız plan'; }));

async function openFile(file) {
  if (!file) return;
  try {
    store.importJson(await file.text());
    editor.fit();
    toast(`"${store.plan.name}" açıldı.`);
  } catch (err) { toast(`Dosya açılamadı: ${err.message}`, 'error'); }
}
function saveJson() { download(`${fileSlug(store.plan.name)}.json`, new Blob([store.exportJson()], { type: 'application/json' })); }
function savePlanPng() {
  if (!store.plan.rooms.length) { toast('Plan boş; dışa aktarılacak bir şey yok.', 'warn'); return; }
  renderPlanImage(store.plan, store.derived, sim.heat).toBlob((b) => download(`${fileSlug(store.plan.name)}.png`, b));
}
function save3dPng() {
  if (!is3D()) { toast('Önce 3B görünüme geçin, sonra yeniden deneyin.', 'warn'); return; }
  view3d.snapshot((b) => download(`${fileSlug(store.plan.name)}-3b.png`, b));
}
$('stage').addEventListener('dragover', (e) => e.preventDefault());
$('stage').addEventListener('drop', (e) => { e.preventDefault(); openFile(e.dataTransfer.files[0]); });

/* ------------------------------------------------------------------ modlar */
function setMode(mode) {
  if (mode === store.ui.mode) return;
  if (mode === 'plan' && store.view.camera === 'walk') api.setCamera('orbit');
  store.setUi({ mode, tool: 'select' });
}

let shown = '';
function layout() {
  const { mode } = store.ui, d3 = is3D(), key = `${mode}|${d3}`;
  if (key === shown) return;
  const modeChanged = shown.split('|')[0] !== mode;
  shown = key;
  app.dataset.mode = mode;
  MODES.forEach(([id], i) => modeBtns[i].setAttribute('aria-current', id === mode ? 'page' : 'false'));
  if (modeChanged) {
    const { left, right } = panels[mode];
    $('left').replaceChildren(left.el); $('left').scrollTop = 0;
    $('right').replaceChildren(...(right ? [right.el] : [])); $('right').hidden = !right;
    if (mode === 'plan') timeline.stop();
  }
  timeline.el.hidden = mode === 'plan';
  c2d.hidden = d3; c3d.hidden = !d3; $('labels').hidden = !d3;
  editor.setActive(!d3); view3d?.setActive(d3);
  if (!d3) editor.fit();
  if (d3 && !view3d) toast('Tarayıcınız WebGL2 desteklemiyor; 3B görünüm açılamadı. Gün ışığı modunda "Plan" görünümünü kullanabilirsiniz.', 'error');
}

/* ---------------------------------------- değişiklikleri kare başına birleştir */
const pending = new Set();
let queued = 0;
function schedule(what) { pending.add(what); if (!queued) queued = requestAnimationFrame(flush); }
function flush() {
  queued = 0;
  const onlyTime = pending.size === 1 && pending.has('time');
  pending.clear();
  layout();
  const { left, right } = panels[store.ui.mode];
  if (onlyTime) { left.tick?.(); right?.tick?.(); stage.tick(); } else { left.update(); right?.update(); stage.update(); }
  timeline.update();
  undoBtn.disabled = !store.canUndo; redoBtn.disabled = !store.canRedo;
  if (document.activeElement !== nameInput) nameInput.value = store.plan.name;
  document.title = `${store.plan.name} – Işıkplan`;
  editor.request();
}
store.on(schedule);

/* --------------------------------------------------------------- kısayollar */
const TOOL_KEYS = { KeyV: 'select', KeyR: 'room', KeyK: 'door', KeyB: 'passage', KeyL: 'glassDoor', KeyP: 'window' };
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, select, textarea')) return;
  if (e.ctrlKey || e.metaKey) {
    const run = { KeyZ: () => (e.shiftKey ? store.redo() : store.undo()), KeyY: () => store.redo(), KeyS: saveJson, KeyD: duplicateSelection }[e.code];
    if (run) { e.preventDefault(); run(); }
    return;
  }
  if (store.ui.mode !== 'plan' || e.altKey) return;
  const room = store.selectedRoom, op = store.selectedOpening;
  if (e.code === 'Escape') { editor.cancel(); store.setUi({ tool: 'select', selection: null }); }
  else if (e.code === 'Delete' || e.code === 'Backspace') { if (room) act.deleteRoom(store, room.id); else if (op) act.deleteOpening(store, op.id); }
  else if (op && e.code === 'KeyF') act.updateOpening(store, op.id, { hinge: op.hinge ? 0 : 1 });
  else if (op && e.code === 'KeyG') act.updateOpening(store, op.id, { swing: op.swing === 'in' ? 'out' : 'in' });
  else if (room && e.code === 'KeyT') act.rotateRoom(store, room.id);
  else if (ARROWS[e.code] && (room || op)) { e.preventDefault(); nudge(ARROWS[e.code], e.shiftKey ? 0.5 : 0.05, room, op); }
  else if (TOOL_KEYS[e.code]) store.setUi({ tool: TOOL_KEYS[e.code] });
});

function duplicateSelection() {
  if (store.ui.mode !== 'plan') return;
  if (store.selectedRoom) act.duplicateRoom(store, store.selectedRoom.id);
  else if (store.selectedOpening) act.duplicateOpening(store, store.selectedOpening.id);
}
function nudge([dx, dy], step, room, op) {
  if (room) act.updateRoom(store, room.id, { x: r2(room.x + dx * step), y: r2(room.y + dy * step) });
  else act.updateOpening(store, op.id, { offset: Math.max(0, r2(op.offset + (op.side === 'N' || op.side === 'S' ? dx : dy) * step)) });
}

flush();
