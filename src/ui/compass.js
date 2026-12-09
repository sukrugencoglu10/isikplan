/** Sürüklenebilir pusula: plan sabit durur, kuzey halkası döner. */
import { sunPosition, compassName } from '../sun/solar.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text) e.textContent = text; return e; };

export function createCompass(store, size = 132) {
  const svg = s('svg', { viewBox: '-60 -60 120 120', width: size, height: size, class: 'compass-dial', role: 'slider', tabindex: 0, 'aria-label': 'Bina yönelimi', 'aria-valuemin': 0, 'aria-valuemax': 359 });
  svg.append(s('circle', { r: 56, class: 'cd-bg' }));
  const ring = s('g', {});
  for (let a = 0; a < 360; a += 15) ring.append(s('line', { x1: 0, y1: -54, x2: 0, y2: a % 45 ? -50 : -47, transform: `rotate(${a})`, class: 'cd-tick' }));
  const letters = [['K', 0], ['D', 90], ['G', 180], ['B', 270]].map(([t, a]) => { const e = s('text', { class: a === 0 ? 'cd-n' : 'cd-l' }, t); ring.append(e); return [e, a]; });
  ring.append(s('path', { d: 'M0 -33 L5 -20 L0 -23 L-5 -20z', class: 'cd-arrow' }));
  const house = s('g', { class: 'cd-house' });
  house.append(s('rect', { x: -13, y: -10, width: 26, height: 20 }), s('path', { d: 'M-3 -10v8h16M-3 10v-7' }));
  const sunDot = s('g', {});
  sunDot.append(s('line', { x1: 0, y1: -46, x2: 0, y2: -17, class: 'cd-ray' }), s('circle', { cy: -46, r: 5.5, class: 'cd-sun' }));
  svg.append(ring, house, sunDot);

  let drag = null;
  const ang = (e) => { const b = svg.getBoundingClientRect(); return (Math.atan2(e.clientX - b.left - b.width / 2, -(e.clientY - b.top - b.height / 2)) * 180) / Math.PI; };
  const setBearing = (v) => store.setSun({ bearing: ((Math.round(v) % 360) + 360) % 360 });
  svg.addEventListener('pointerdown', (e) => { svg.setPointerCapture(e.pointerId); drag = { a: ang(e), b: store.sun.bearing }; e.preventDefault(); svg.focus({ preventScroll: true }); });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    let v = drag.b - (ang(e) - drag.a);
    const near = Math.round(v / 45) * 45;
    if (Math.abs(v - near) < 4) v = near;
    setBearing(v);
  });
  for (const t of ['pointerup', 'pointercancel']) svg.addEventListener(t, () => { drag = null; });
  svg.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
    if (d) { setBearing(store.sun.bearing + d); e.preventDefault(); e.stopPropagation(); }
  });

  function update() {
    const b = store.sun.bearing;
    ring.setAttribute('transform', `rotate(${-b})`);
    for (const [e, a] of letters) e.setAttribute('transform', `rotate(${a}) translate(0 -38) rotate(${b - a})`);
    const p = sunPosition(store.sun);
    sunDot.setAttribute('transform', `rotate(${p.azimuth - b})`);
    sunDot.style.display = p.altitude > 0 ? '' : 'none';
    svg.setAttribute('aria-valuenow', b);
    svg.setAttribute('aria-valuetext', `Planın üst kenarı ${compassName(b)} (${b} derece)`);
  }
  update();
  return { el: svg, update };
}
