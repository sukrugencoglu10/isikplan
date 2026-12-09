/** 3B ve Gün Işığı modlarının sol panelleri. */
import { h, button, segmented, toggle, swap } from './dom.js';
import { createCompass } from './compass.js';
import { CITIES, MONTHS, SEASONS, sunTimes, formatHour, compassName } from '../sun/solar.js';
import { typeOf } from '../core/model.js';

export function createViewPanel(store, api) {
  const cam = segmented('Kamera', [['orbit', 'Serbest kamera'], ['walk', 'İç gezinme']], (v) => api.setCamera(v));
  const t = {
    ceiling: toggle('Tavanı göster', (v) => store.setView({ ceiling: v })),
    labels: toggle('Oda ve geçiş etiketleri', (v) => store.setView({ labels: v })),
    doorsOpen: toggle('Kapılar açık', (v) => store.setView({ doorsOpen: v }), 'Gün ışığı hesabını da etkiler.'),
    shafts: toggle('Işık huzmeleri', (v) => store.setView({ shafts: v })),
  };
  const cutOut = h('output', {});
  const cut = h('input', { type: 'range', min: '0.3', max: '2.7', step: '0.1', 'aria-label': 'Kesit yüksekliği', oninput: () => store.setView({ cut: cut.valueAsNumber }) });
  const cutRow = h('label', { class: 'slider' }, h('span', {}, 'Kesit yüksekliği', cutOut), cut);
  const orbitBox = h('section', {}, h('h2', {}, 'Bakış'),
    h('div', { class: 'row' }, button('İzometrik', { onclick: () => api.preset('iso') }), button('Üstten', { onclick: () => api.preset('top') }), button('Cephe', { onclick: () => api.preset('front') })),
    h('p', { class: 'hint' }, 'Sürükle: döndür. Sağ tuş veya Shift + sürükle: kaydır. Tekerlek: yakınlaş.'));
  const list = h('ul', { class: 'roomlist' });
  const walkBox = h('section', {}, h('h2', {}, 'Odaya yürü'), h('p', { class: 'hint' }, 'Bir oda seçin; kamera kapılardan geçerek oraya yürür.'), list);
  const el = h('div', {}, h('section', {}, h('h2', {}, 'Kamera'), cam.el), orbitBox,
    h('section', {}, h('h2', {}, 'Görünüm'), t.ceiling.el, cutRow, t.labels.el, t.doorsOpen.el, t.shafts.el), walkBox);

  function update() {
    const { view, plan } = store, walk = view.camera === 'walk';
    cam.set(view.camera);
    for (const k in t) t[k].set(view[k]);
    t.ceiling.el.hidden = walk; orbitBox.hidden = walk;
    cutRow.hidden = walk || view.ceiling;
    const maxH = Math.max(2.4, ...plan.rooms.map((r) => r.h));
    cut.max = String(maxH);
    cut.value = view.cut;
    cutOut.textContent = view.cut >= maxH - 0.01 ? 'tam duvar' : `${view.cut.toFixed(1).replace('.', ',')} m`;
    swap(list, plan.rooms.map((r) => h('li', {}, h('button', { type: 'button', data: { k: `go-${r.id}` }, onclick: () => api.walkTo(r.id) }, h('i', { style: `background:${typeOf(r).color}` }), h('span', {}, r.name)))));
  }
  return { el, update };
}

export function createSunPanel(store) {
  const season = segmented('Mevsim', SEASONS.map((s) => [s.month, s.label]), (m) => store.setSun({ month: m, day: 21 }));
  const month = h('select', { 'aria-label': 'Ay', onchange: () => store.setSun({ month: +month.value, day: 21 }) }, MONTHS.map((m, i) => h('option', { value: String(i + 1) }, `21 ${m}`)));
  const city = h('select', {
    'aria-label': 'Konum',
    onchange: () => {
      if (city.value === 'custom') { store.setSun({ city: 'custom' }); return; }
      const { lat, lon, tz } = CITIES[city.value];
      store.setSun({ city: city.value, lat, lon, tz });
    },
  }, Object.entries(CITIES).map(([k, c]) => h('option', { value: k }, c.label)), h('option', { value: 'custom' }, 'Özel koordinat…'));

  const coord = (k, label, min, max, step) => {
    const i = h('input', {
      type: 'number', min: String(min), max: String(max), step: String(step),
      onchange: () => { if (i.checkValidity() && Number.isFinite(i.valueAsNumber)) store.setSun({ [k]: i.valueAsNumber }); else i.value = store.sun[k]; },
    });
    return { i, el: h('label', { class: 'field' }, h('span', {}, label), i) };
  };
  const coords = { lat: coord('lat', 'Enlem °', -66, 66, 0.01), lon: coord('lon', 'Boylam °', -180, 180, 0.01), tz: coord('tz', 'Saat dilimi (UTC+)', -12, 14, 0.5) };
  const custom = h('div', { class: 'grid2' }, Object.values(coords).map((c) => c.el));
  const times = h('p', { class: 'hint' });

  const dial = createCompass(store, 136);
  const facing = segmented('Planın üst kenarının yönü', [[0, 'K'], [90, 'D'], [180, 'G'], [270, 'B']], (v) => store.setSun({ bearing: v }));
  const deg = h('input', { type: 'number', min: '0', max: '359', step: '1', 'aria-label': 'Yönelim açısı', onchange: () => store.setSun({ bearing: (((Math.round(deg.valueAsNumber) || 0) % 360) + 360) % 360 }) });
  const facades = h('p', { class: 'hint' });
  const sky = segmented('Gökyüzü', [['clear', 'Açık'], ['partly', 'Parçalı'], ['overcast', 'Kapalı']], (v) => store.setSun({ sky: v }));
  const shafts = toggle('Işık huzmeleri', (v) => store.setView({ shafts: v }));
  const path = toggle('Güneş yolu', (v) => store.setView({ sunPath: v }));

  const el = h('div', {},
    h('section', {}, h('h2', {}, 'Tarih ve konum'), season.el,
      h('div', { class: 'grid2' }, h('label', { class: 'field' }, h('span', {}, 'Ay'), month), h('label', { class: 'field' }, h('span', {}, 'Konum'), city)),
      custom, times),
    h('section', {}, h('h2', {}, 'Bina yönelimi'),
      h('div', { class: 'orient' }, dial.el, h('div', {}, h('span', { class: 'cap' }, 'Planın üst kenarı'), facing.el, h('label', { class: 'field' }, h('span', {}, 'Açı'), h('span', { class: 'unit', data: { u: '°' } }, deg)))),
      facades),
    h('section', {}, h('h2', {}, 'Gökyüzü'), sky.el),
    h('section', {}, h('h2', {}, '3B katmanları'), shafts.el, path.el));

  function update() {
    const { sun, view } = store;
    season.set(sun.month); month.value = String(sun.month);
    city.value = Object.hasOwn(CITIES, sun.city) ? sun.city : 'custom';
    custom.hidden = city.value !== 'custom';
    for (const k in coords) if (document.activeElement !== coords[k].i) coords[k].i.value = sun[k];
    const t = sunTimes(sun);
    times.textContent = t.rise === null ? 'Bu tarihte güneş doğup batmıyor.' : `Gün doğumu ${formatHour(t.rise)}, batımı ${formatHour(t.set)}.`;
    facing.set(sun.bearing); sky.set(sun.sky); dial.update();
    if (document.activeElement !== deg) deg.value = sun.bearing;
    const dir = (a) => compassName(sun.bearing + a).toLocaleLowerCase('tr');
    facades.textContent = `Üst cephe ${dir(0)}, sağ ${dir(90)}, alt ${dir(180)}, sol ${dir(270)} yönüne bakıyor.`;
    shafts.set(view.shafts); path.set(view.sunPath);
  }
  return { el, update, tick: dial.update };
}
