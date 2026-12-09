/** Oda bazlı gün ışığı raporu. */
import { h, swap } from './dom.js';
import { isOutdoor, typeOf, isGlazed } from '../core/model.js';
import { netArea } from '../core/walls.js';
import { DAY_START, DAY_END, LEVELS } from '../sun/daylight.js';
import { HEAT_MODES, rampCss, fmtLux } from '../sun/heatmap.js';
import { formatHour, MONTHS } from '../sun/solar.js';
import { facadeAzimuth } from '../core/autoOpenings.js';

const LEVEL_COLOR = { low: '#70445c', mid: '#d97a3e', high: '#f3b33c' };

export function createReport(store, sim) {
  const cards = new Map();
  const head = h('p', { class: 'hint' });
  const legend = h('ul', { class: 'levels' }, LEVELS.map((l, i) => h('li', {}, h('i', { style: `background:${LEVEL_COLOR[l.id]}` }), `${l.label} `,
    h('small', {}, i === 0 ? `< ${LEVELS[1].min} lux` : i === 1 ? `${l.min}–${LEVELS[2].min}` : `> ${l.min}`))));
  const list = h('div', { class: 'report' });
  const notes = h('div', {});
  const el = h('div', {}, h('section', {}, h('h2', {}, 'Oda gün ışığı raporu'), head, legend, list), notes,
    h('p', { class: 'fine' }, 'Düzey, 08.00–18.00 arasındaki tipik aydınlığın ortalamasıdır. Değerler ön tasarım tahminidir; çevre binalar, perde ve mobilya hesaba katılmaz.'));

  /** Tarih/plan değişince kartları kurar. */
  function update() {
    cards.clear();
    if (!store.plan.rooms.length) {
      head.textContent = 'Rapor için önce Plan modunda oda ekleyin.';
      list.replaceChildren(); notes.replaceChildren();
      return;
    }
    const { day } = sim;
    head.textContent = `${store.sun.day} ${MONTHS[store.sun.month - 1]} günü. Şerit 05.00–21.00 arasını gösterir; turuncu çizgi doğrudan güneştir. Tıklayınca o saate gidilir.`;
    const rows = store.plan.rooms.map((r) => ({ r, d: day.rooms.get(r.id) })).sort((a, b) => isOutdoor(a.r) - isOutdoor(b.r) || b.d.mean - a.d.mean);
    swap(list, rows.map(({ r, d }) => card(r, d, day.steps)));
    swap(notes, advice(rows));
    tick();
  }

  function card(r, d, steps) {
    const now = h('b', {}), sunNow = h('span', { class: 'sunnow' }), cursor = h('i', { class: 'cursor' });
    const hours = d.sunHours.toLocaleString('tr-TR');
    const cells = d.lux.map((v, i) => h('span', {
      style: `background:${v < 1 ? '#d9deda' : rampCss(HEAT_MODES.lux.norm(v))}`, class: d.entering[i] ? 'sunny' : '',
      title: `${formatHour(steps[i] - 0.25)}–${formatHour(steps[i] + 0.25)}: ${fmtLux(v)} lux${d.entering[i] ? ', doğrudan güneş' : ''}`,
    }));
    const strip = h('div', {
      class: 'strip', role: 'img', 'aria-label': `${r.name}: ${hours} saat doğrudan güneş, gün ortalaması ${fmtLux(d.mean)} lux`,
      onclick: (e) => {
        const b = strip.getBoundingClientRect();
        store.setSun({ hour: Math.round((DAY_START + ((e.clientX - b.left) / b.width) * (DAY_END - DAY_START)) * 12) / 12 });
      },
    }, cells, cursor);
    cards.set(r.id, { now, sunNow, cursor });
    const level = isOutdoor(r) ? h('span', { class: 'lvl' }, 'Dış mekân') : h('span', { class: 'lvl' }, h('i', { style: `background:${LEVEL_COLOR[d.level.id]}` }), d.level.label);
    return h('article', {}, h('header', {}, h('h3', {}, r.name), level), strip,
      h('div', { class: 'nums' }, h('span', {}, 'Şimdi ', now, sunNow), h('span', {}, 'Güneş ', h('b', {}, `${hours} sa`))));
  }

  /** Yalnızca saat değişince hafif güncelleme. */
  function tick() {
    if (!cards.size) return;
    const { moment } = sim, x = ((store.sun.hour - DAY_START) / (DAY_END - DAY_START)) * 100;
    for (const [id, c] of cards) {
      const m = moment.rooms.get(id);
      if (!m) continue;
      c.now.textContent = `${fmtLux(m.typical)} lux`;
      c.sunNow.textContent = m.entering ? 'güneş giriyor' : '';
      c.cursor.style.left = `${x}%`;
    }
  }

  function advice(rows) {
    const tips = [];
    for (const { r, d } of rows) {
      if (!typeOf(r).habitable || d.level.id === 'high') continue;
      const wins = store.derived.openings.filter((p) => isGlazed(p.o) && p.fits && p.wall.kind === 'exterior' && (p.neg === r.id || p.pos === r.id));
      const ratio = wins.reduce((s, p) => s + p.o.width * p.o.height, 0) / netArea(r, store.derived.walls);
      const north = wins.every((p) => { const a = facadeAzimuth(p.wall, r.id, store.sun.bearing); return a < 60 || a > 300; });
      if (!wins.length) tips.push(`${r.name}: dış cepheden pencere almıyor.`);
      else if (north) tips.push(`${r.name}: pencereleri kuzeye bakıyor, doğrudan güneş sınırlı.`);
      else if (ratio < typeOf(r).glazing) tips.push(`${r.name}: cam alanı döşemenin yüzde ${Math.round(ratio * 100)} kadarı. Pencereyi büyütmek düzeyi artırır.`);
      else if (d.level.id === 'low') tips.push(`${r.name}: bu ayda aydınlık düşük. Başka bir cepheye pencere eklemeyi deneyin.`);
    }
    return tips.length ? h('section', {}, h('h2', {}, 'Öneriler'), h('ul', { class: 'tips' }, tips.slice(0, 5).map((t) => h('li', {}, t)))) : null;
  }
  return { el, update, tick };
}
