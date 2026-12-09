/** Küçük DOM yardımcıları, ikonlar ve ortak form bileşenleri. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && !k.startsWith('aria') && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const P = {
  select: 'M5 3l13 8-6 1.500L9 19z',
  room: 'M4 4h16v16H4zM4 10h8M12 4v6',
  door: 'M5 20V5M5 5a15 15 0 0 1 15 15M5 20h15',
  passage: 'M3 12h4M17 12h4M9 8l-2 4 2 4M15 8l2 4-2 4M9.500 12h5',
  glassDoor: 'M3 5h18v14H3zM12 5v14M8 12h1M15 12h1',
  window: 'M4 4h16v16H4zM12 4v16M4 12h16',
  undo: 'M8 5L4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3', redo: 'M16 5l4 4-4 4M20 9H10a6 6 0 0 0 0 12h3',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5', copy: 'M8 8h12v12H8zM4 16V4h12',
  rotate: 'M20 12a8 8 0 1 1-3-6.200M20 3v5h-5', hinge: 'M12 3v18M8 8l-4 4 4 4M16 8l4 4-4 4', swing: 'M3 12h18M8 8l4-4 4 4M8 16l4 4 4-4',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  play: 'M7 4l13 8-13 8z', pause: 'M7 4v16M17 4v16', file: 'M6 3h8l4 4v14H6zM14 3v4h4', walk: 'M13 4.500a1.500 1.500 0 1 0 0-.1M12 8l-3 4 4 3v6M9 12l-2 3M12 8l3 3 3 1M11 15l-3 6',
  auto: 'M4 20L15 9M17 3v4M15 5h4M20 11v3M18.500 12.500h3M9 4v3M7.500 5.500h3', close: 'M5 5l14 14M19 5L5 19', sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
};
export function icon(name, size = 18) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('aria-hidden', 'true'); s.classList.add('ico');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', P[name]); s.append(p);
  return s;
}

export const button = (label, props, ico) => h('button', { type: 'button', class: 'btn', ...props }, ico && icon(ico), label);

export function segmented(label, options, onPick) {
  const btns = options.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => onPick(v) }, t));
  const el = h('div', { class: 'seg', role: 'group', 'aria-label': label }, btns);
  return { el, set(v) { options.forEach(([o], i) => btns[i].setAttribute('aria-pressed', String(o === v))); } };
}

export function toggle(label, onChange, hint) {
  const input = h('input', { type: 'checkbox', onchange: (e) => onChange(e.target.checked) });
  return { el: h('label', { class: 'check' }, input, h('span', {}, label, hint && h('small', {}, hint))), set(v) { input.checked = v; } };
}

/** Değer, odak kaybında ya da Enter ile işlenir; geçersiz girişte eski değere döner. */
export function numberField(label, value, { min, max, step = 0.05, unit = 'm', key }, onCommit) {
  const input = h('input', {
    type: 'number', min: String(min), max: String(max), step: String(step), value: String(value), data: { k: key ?? label }, inputmode: 'decimal',
    onchange: () => {
      const v = input.valueAsNumber;
      if (!Number.isFinite(v)) { input.value = value; return; }
      const c = Math.min(max, Math.max(min, v));
      input.value = c;
      onCommit(Math.round(c * 100) / 100);
    },
  });
  return h('label', { class: 'field' }, h('span', {}, label), h('span', { class: 'unit', data: { u: unit } }, input));
}

/** İçeriği değiştirirken odaktaki alanı korur. */
export function swap(root, ...kids) {
  const k = root.contains(document.activeElement) ? document.activeElement.dataset?.k : null;
  const top = root.scrollTop;
  root.replaceChildren(...kids.flat(3).filter(Boolean));
  root.scrollTop = top;
  if (k) { const el = [...root.querySelectorAll('[data-k]')].find((e) => e.dataset.k === k); el?.focus({ preventScroll: true }); }
}

export function toast(msg, level = 'info') {
  const el = h('div', { class: `toast ${level}` }, msg);
  const box = document.getElementById('toasts');
  box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), 4200);
}

export function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export const fileSlug = (s) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plan';
