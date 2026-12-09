/** Analiz sonuçlarının tembel önbelleği: yalnızca istenince ve girdisi değişince hesaplar. */
import { analyzePlan, evaluateMoment, evaluateDay } from './daylight.js';
import { buildHeatCanvas, buildLightMap } from './heatmap.js';

export function createSimulation(store) {
  const cache = {};
  const memo = (name, key, fn) => {
    if (cache[name]?.key !== key) cache[name] = { key, value: fn() };
    return cache[name].value;
  };
  const planKey = () => `${store.derived.rev}|${store.view.doorsOpen}`;
  const dateKey = () => { const s = store.sun; return `${planKey()}|${s.month}|${s.day}|${s.lat}|${s.lon}|${s.tz}|${s.bearing}|${s.sky}`; };
  const sim = {
    get analysis() { return memo('analysis', planKey(), () => analyzePlan(store.plan, store.derived, store.view.doorsOpen)); },
    get moment() { return memo('moment', `${dateKey()}|${store.sun.hour}`, () => evaluateMoment(sim.analysis, store.sun, store.sun.hour, 3)); },
    get day() { return memo('day', dateKey(), () => evaluateDay(sim.analysis, store.sun)); },
    /** Etkin ısı haritası; kapalıysa null. */
    get heat() {
      const mode = store.view.heat;
      if (mode === 'none' || store.ui.mode !== 'sun' || !store.plan.rooms.length) return null;
      const key = `${mode}|${mode === 'df' ? planKey() : mode === 'sun' ? dateKey() : `${dateKey()}|${store.sun.hour}`}`;
      return memo('heat', key, () => ({ ...buildHeatCanvas(sim.analysis, mode, mode === 'lux' ? sim.moment : null, mode === 'sun' ? sim.day : null), key }));
    },
    get lightMap() { return memo('light', `${dateKey()}|${store.sun.hour}`, () => buildLightMap(sim.analysis, sim.moment)); },
  };
  return sim;
}
