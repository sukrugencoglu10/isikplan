/**
 * Uygulama durumu: plan (geri alınabilir), güneş ayarları, görünüm ayarları, arayüz.
 * Abonelere hangi bölümün değiştiği bildirilir: 'plan' | 'sun' | 'view' | 'ui' | 'time'.
 */
import { emptyPlan, sanitizePlan, clamp } from './model.js';
import { deriveWalls, resolveAll } from './walls.js';
import { runAuto } from './autoOpenings.js';
import { validate } from './validate.js';

const STORAGE_KEY = 'isikplan.v1';

export const DEFAULT_SUN = { hour: 10.5, month: 3, day: 21, bearing: 0, city: 'istanbul', lat: 41.01, lon: 28.98, tz: 3, sky: 'clear' };
export const DEFAULT_VIEW = {
  ceiling: false, cut: 2.7, labels: true, doorsOpen: false, shafts: true, sunPath: true,
  heat: 'none', camera: 'orbit', sunSurface: '3d', linkWalls: true, dims: true,
};

export function createStore(initialPlan) {
  const subs = new Set();
  const undoStack = [], redoStack = [];
  let gesture = null, derived = null, rev = 0;

  const store = {
    plan: initialPlan ?? emptyPlan(),
    sun: { ...DEFAULT_SUN },
    view: { ...DEFAULT_VIEW },
    ui: { mode: 'plan', tool: 'select', selection: null },

    /** Plandan türetilen duvarlar, açıklıklar ve uyarılar (önbellekli). */
    get derived() {
      if (!derived) {
        const walls = deriveWalls(store.plan.rooms);
        const openings = resolveAll(store.plan, walls);
        const byId = new Map(store.plan.rooms.map((r) => [r.id, r]));
        derived = { walls, openings, byId, issues: validate(store.plan, walls, openings), rev };
      }
      return derived;
    },

    on(fn) { subs.add(fn); return () => subs.delete(fn); },

    /** auto: odalar değiştiyse otomatik açıklıkları yeniden üret. */
    edit(fn, { auto = false, history = true } = {}) {
      const before = history && !gesture ? snapshot() : null;
      fn(store.plan);
      if (auto && store.plan.autoMode) store.plan.openings = runAuto(store.plan, store.sun.bearing);
      if (before && before !== snapshot()) { undoStack.push(before); trim(); redoStack.length = 0; }
      planChanged();
    },

    /** Sürükleme gibi sürekli düzenlemeleri tek geri alma adımında toplar. */
    beginGesture() { if (!gesture) gesture = snapshot(); },
    endGesture() {
      if (gesture && gesture !== snapshot()) { undoStack.push(gesture); trim(); redoStack.length = 0; emit('ui'); }
      gesture = null;
      save();
    },
    cancelGesture() {
      if (gesture) { store.plan = JSON.parse(gesture); gesture = null; planChanged(); }
    },

    undo() { swap(undoStack, redoStack); },
    redo() { swap(redoStack, undoStack); },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },

    /** Elle yapılan tüm değişiklikleri bırakıp açıklıkları sıfırdan yerleştirir. */
    resetOpenings() {
      store.edit((p) => {
        p.openings = []; p.suppressed = [];
        p.openings = runAuto(p, store.sun.bearing);
      });
    },

    replacePlan(plan) { store.edit(() => { store.plan = plan; }); store.setUi({ selection: null }); emit('load'); },

    setSun(patch) { Object.assign(store.sun, patch); emit(Object.keys(patch).every((k) => k === 'hour') ? 'time' : 'sun'); save(); },
    setView(patch) { Object.assign(store.view, patch); emit('view'); save(); },
    setUi(patch) { Object.assign(store.ui, patch); emit('ui'); },
    select(kind, id) { store.setUi({ selection: kind ? { kind, id } : null }); },

    get selectedRoom() { const s = store.ui.selection; return s?.kind === 'room' ? store.plan.rooms.find((r) => r.id === s.id) ?? null : null; },
    get selectedOpening() { const s = store.ui.selection; return s?.kind === 'opening' ? store.plan.openings.find((o) => o.id === s.id) ?? null : null; },

    exportJson() {
      return JSON.stringify({ app: 'isikplan', version: 1, plan: store.plan, sun: store.sun }, null, 2);
    },
    importJson(text) {
      let raw;
      try { raw = JSON.parse(text); } catch { throw new Error('Dosya geçerli bir JSON değil.'); }
      const plan = sanitizePlan(raw);
      if (raw.sun) Object.assign(store.sun, cleanSun(raw.sun));
      store.replacePlan(plan);
      emit('sun');
    },

    restore() {
      try {
        const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (!raw) return false;
        store.plan = sanitizePlan(raw);
        Object.assign(store.sun, cleanSun(raw.sun ?? {}));
        for (const k of Object.keys(DEFAULT_VIEW)) if (typeof raw.view?.[k] === typeof DEFAULT_VIEW[k]) store.view[k] = raw.view[k];
        store.view.camera = 'orbit';
        derived = null;
        return store.plan.rooms.length > 0;
      } catch { return false; }
    },
  };

  const snapshot = () => JSON.stringify(store.plan);
  const trim = () => { if (undoStack.length > 120) undoStack.shift(); };
  function emit(what) { for (const fn of [...subs]) fn(what); }
  function planChanged() {
    derived = null; rev++;
    const s = store.ui.selection;
    if (s && !(s.kind === 'room' ? store.plan.rooms : store.plan.openings).some((e) => e.id === s.id)) store.ui.selection = null;
    emit('plan');
    if (!gesture) save();
  }
  function swap(from, to) {
    if (!from.length || gesture) return;
    to.push(snapshot());
    store.plan = JSON.parse(from.pop());
    planChanged();
  }
  let timer = 0;
  function save() {
    if (typeof localStorage === 'undefined') return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ plan: store.plan, sun: store.sun, view: store.view })); } catch { /* kota / gizli mod */ }
    }, 250);
  }
  return store;
}

function cleanSun(s) {
  const out = {};
  const num = (k, lo, hi) => { if (Number.isFinite(s[k])) out[k] = clamp(s[k], lo, hi); };
  num('hour', 5, 21); num('month', 1, 12); num('day', 1, 31); num('bearing', 0, 359);
  num('lat', -66, 66); num('lon', -180, 180); num('tz', -12, 14);
  if (['clear', 'partly', 'overcast'].includes(s.sky)) out.sky = s.sky;
  if (typeof s.city === 'string') out.city = s.city;
  return out;
}
