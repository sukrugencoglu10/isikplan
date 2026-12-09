/** Zaman çubuğu: günün güneş yüksekliği eğrisi üzerinde kaydırıcı + oynatma. */
import { h, icon } from './dom.js';
import { sunPosition, sunTimes, formatHour, compassName, MONTHS } from '../sun/solar.js';

const H0 = 5, H1 = 21;

export function createTimeline(store) {
  const time = h('output', { class: 'tl-time' });
  const info = h('div', { class: 'tl-info' });
  const range = h('input', { type: 'range', min: String(H0), max: String(H1), step: String(1 / 12), class: 'tl-range', 'aria-label': 'Günün saati', oninput: () => { stop(); store.setSun({ hour: range.valueAsNumber }); } });
  const curve = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  curve.setAttribute('viewBox', '0 0 160 40'); curve.setAttribute('preserveAspectRatio', 'none'); curve.setAttribute('class', 'tl-curve'); curve.setAttribute('aria-hidden', 'true');
  const ticks = h('div', { class: 'tl-ticks', 'aria-hidden': 'true' }, Array.from({ length: (H1 - H0) / 1 + 1 }, (_, i) => h('span', { style: `left:${(i / (H1 - H0)) * 100}%`, class: i % 3 === 1 ? 'maj' : '' }, i % 3 === 1 ? String(H0 + i).padStart(2, '0') : '')));
  const playBtn = h('button', { type: 'button', class: 'btn round', onclick: () => (timer ? stop() : play()) });
  const el = h('div', { class: 'timeline' }, playBtn, h('div', { class: 'tl-read' }, time, info), h('div', { class: 'tl-track' }, curve, ticks, range));

  let timer = 0, last = 0, dateKey = '';
  function play() {
    last = performance.now();
    const step = (now) => {
      const dt = (now - last) / 1000; last = now;
      const t = sunTimes(store.sun);
      let hour = store.sun.hour + dt * 0.9;
      if (hour > Math.min(H1, (t.set ?? H1) + 0.2)) hour = Math.max(H0, (t.rise ?? H0) - 0.1);
      store.setSun({ hour });
      timer = requestAnimationFrame(step);
    };
    timer = requestAnimationFrame(step);
    paintPlay();
  }
  function stop() { cancelAnimationFrame(timer); timer = 0; paintPlay(); }
  function paintPlay() { playBtn.replaceChildren(icon(timer ? 'pause' : 'play')); playBtn.setAttribute('aria-label', timer ? 'Durdur' : 'Günü oynat'); playBtn.title = timer ? 'Durdur' : 'Günü oynat'; }

  function update() {
    const { sun } = store, p = sunPosition(sun);
    if (document.activeElement !== range || Math.abs(range.valueAsNumber - sun.hour) > 0.05) range.value = sun.hour;
    time.textContent = formatHour(sun.hour);
    range.setAttribute('aria-valuetext', formatHour(sun.hour));
    info.textContent = p.altitude > 0 ? `${sun.day} ${MONTHS[sun.month - 1]} · güneş ${Math.round(p.altitude)}° ${compassName(p.azimuth)}` : `${sun.day} ${MONTHS[sun.month - 1]} · güneş ufkun altında`;
    const k = `${sun.month}|${sun.lat}|${sun.lon}|${sun.tz}`;
    if (k !== dateKey) {
      dateKey = k;
      let d = 'M0 40';
      for (let i = 0; i <= 160; i++) { const a = sunPosition(sun, H0 + (i / 160) * (H1 - H0)).altitude; d += `L${i} ${(40 - Math.max(0, a) * 0.5).toFixed(2)}`; }
      const t = sunTimes(sun), X = (v) => ((v - H0) / (H1 - H0)) * 160;
      curve.innerHTML = `<path d="${d}L160 40z" class="tl-fill"/>${[t.rise, t.set].map((v) => (v === null ? '' : `<line x1="${X(v)}" x2="${X(v)}" y1="26" y2="40" class="tl-edge" vector-effect="non-scaling-stroke"/>`)).join('')}`;
      curve.setAttribute('data-times', `${formatHour(t.rise)}–${formatHour(t.set)}`);
    }
  }
  paintPlay(); update();
  return { el, update, stop };
}
