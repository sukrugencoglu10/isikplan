/** Planın Canvas 2D çizimi. Editör, mini harita ve PNG dışa aktarma aynı fonksiyonu kullanır. */
import { typeOf, hasSwing, planBounds, r2 } from '../core/model.js';
import { netArea } from '../core/walls.js';
import { sectorOf } from '../core/swing.js';

export const INK = '#1d2b33';
export const FONT = '"Bahnschrift", "DIN Alternate", "Barlow", "Segoe UI", system-ui, sans-serif';
const C = { paper: '#eef1ee', grid: '#dfe4e0', gridBold: '#cfd6d1', inner: '#46555d', select: '#0b6e8f', error: '#c0392b', warn: '#b36b00', dim: '#6b7a80', auto: '#0b6e8f' };

export const fmtM = (v) => r2(v).toFixed(2).replace('.', ',');
export const fmtArea = (v) => `${v.toFixed(1).replace('.', ',')} m²`;

/**
 * cam: { s: px/metre, ox, oy } — ekran = plan * s + o
 * opt: { selection, hover, heat, dims, labels, grid, ghost, guides, issues, simple, w, h }
 */
export function drawPlan(ctx, plan, derived, cam, opt = {}) {
  const { s } = cam;
  const X = (x) => x * s + cam.ox, Y = (y) => y * s + cam.oy;
  const bad = issueSets(opt.issues ? derived.issues : []);
  const heatOn = !!opt.heat;

  if (opt.grid) drawGrid(ctx, cam, opt.w, opt.h);

  /* döşemeler */
  for (const r of plan.rooms) {
    ctx.fillStyle = typeOf(r).color;
    ctx.fillRect(X(r.x), Y(r.y), r.w * s, r.d * s);
    if (!opt.simple && !heatOn) floorPattern(ctx, r, X, Y, s);
  }
  if (heatOn) {
    const { canvas, rect } = opt.heat;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(canvas, X(rect.x), Y(rect.y), rect.w * s, rect.d * s);
  }
  const hov = opt.hover?.kind === 'room' ? derived.byId.get(opt.hover.id) : null;
  if (hov) { ctx.fillStyle = 'rgba(11,110,143,.07)'; ctx.fillRect(X(hov.x), Y(hov.y), hov.w * s, hov.d * s); }

  /* çakışan alanlar */
  for (const i of derived.issues) {
    if (!opt.issues || i.code !== 'overlap') continue;
    const [a, b] = i.rooms.map((id) => derived.byId.get(id));
    const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.d, b.y + b.d);
    hatch(ctx, X(x0), Y(y0), (x1 - x0) * s, (y1 - y0) * s, C.error);
  }

  /* duvarlar */
  for (const w of derived.walls) {
    const t = w.t, a = w.a - w.ea, b = w.b + w.eb;
    const rect = w.orient === 'h' ? [X(a), Y(w.c - t / 2), (b - a) * s, t * s] : [X(w.c - t / 2), Y(a), t * s, (b - a) * s];
    if (w.kind === 'railing') {
      ctx.fillStyle = '#fff'; ctx.fillRect(...rect);
      ctx.strokeStyle = C.inner; ctx.lineWidth = 1; ctx.strokeRect(...rect);
    } else {
      ctx.fillStyle = w.kind === 'exterior' ? INK : C.inner;
      ctx.fillRect(...rect);
    }
  }

  /* açıklıklar */
  for (const p of derived.openings) {
    const sel = opt.selection?.kind === 'opening' && opt.selection.id === p.o.id;
    const hovO = opt.hover?.kind === 'opening' && opt.hover.id === p.o.id;
    const lvl = bad.openings.get(p.o.id);
    const color = sel ? C.select : lvl === 'error' ? C.error : lvl === 'warn' ? C.warn : hovO ? C.select : INK;
    drawOpening(ctx, p, X, Y, s, color, { sel, lvl, simple: opt.simple });
  }

  /* etiketler */
  if (opt.labels !== false && !opt.simple) {
    for (const r of plan.rooms) roomLabel(ctx, r, netArea(r, derived.walls), X, Y, s, heatOn, bad.rooms.get(r.id));
  }
  if (opt.dims && plan.rooms.length) drawDims(ctx, plan.rooms, X, Y, s);

  /* oda seçimi */
  const sr = opt.selection?.kind === 'room' ? derived.byId.get(opt.selection.id) : null;
  if (sr) drawRoomSelection(ctx, sr, X, Y, s, opt);

  if (opt.issues) {
    for (const p of derived.openings) {
      const lvl = bad.openings.get(p.o.id);
      if (lvl) badge(ctx, X(p.x) + 14, Y(p.y) - 14, lvl);
    }
  }
  if (opt.guides) {
    ctx.strokeStyle = C.select; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
    for (const g of opt.guides) {
      ctx.beginPath();
      if (g.x !== undefined) { ctx.moveTo(X(g.x), 0); ctx.lineTo(X(g.x), opt.h); } else { ctx.moveTo(0, Y(g.y)); ctx.lineTo(opt.w, Y(g.y)); }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  if (opt.ghost) drawGhost(ctx, opt.ghost, X, Y, s);
}

function issueSets(issues) {
  const rooms = new Map(), openings = new Map();
  for (const i of issues) {
    for (const id of i.rooms) if (!i.openings.length && rooms.get(id) !== 'error') rooms.set(id, i.level);
    for (const id of i.openings) if (openings.get(id) !== 'error') openings.set(id, i.level);
  }
  return { rooms, openings };
}

function drawGrid(ctx, cam, w, h) {
  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, w, h);
  const step = cam.s < 14 ? 5 : cam.s < 60 ? 1 : 0.5;
  const line = (v, major, vertical) => {
    ctx.fillStyle = major ? C.gridBold : C.grid;
    if (vertical) ctx.fillRect(Math.round(v), 0, 1, h); else ctx.fillRect(0, Math.round(v), w, 1);
  };
  for (let i = Math.floor(-cam.ox / cam.s / step); i * step * cam.s + cam.ox < w; i++) line(i * step * cam.s + cam.ox, Math.abs((i * step) % 5) < 1e-6, true);
  for (let i = Math.floor(-cam.oy / cam.s / step); i * step * cam.s + cam.oy < h; i++) line(i * step * cam.s + cam.oy, Math.abs((i * step) % 5) < 1e-6, false);
}

function floorPattern(ctx, r, X, Y, s) {
  const f = typeOf(r).floor;
  const step = f === 'tile' ? 0.45 : f === 'deck' ? 0.14 : f === 'stone' ? 0.6 : 0;
  if (!step || step * s < 5) return;
  ctx.save();
  ctx.beginPath(); ctx.rect(X(r.x), Y(r.y), r.w * s, r.d * s); ctx.clip();
  ctx.fillStyle = 'rgba(29,43,51,.07)';
  if (f !== 'deck') for (let x = r.x + step; x < r.x + r.w; x += step) ctx.fillRect(X(x), Y(r.y), 1, r.d * s);
  for (let y = r.y + step; y < r.y + r.d; y += step) ctx.fillRect(X(r.x), Y(y), r.w * s, 1);
  ctx.restore();
}

function drawOpening(ctx, p, X, Y, s, color, { sel, lvl, simple }) {
  const { o } = p, t = Math.max(p.t, 0.12), L = o.width * s, T = t * s;
  ctx.save();
  // Yerel eksen: x duvar boyunca, y duvara dik (+ = pos taraf)
  ctx.translate(X(p.x), Y(p.y));
  if (p.orient === 'v') ctx.transform(0, 1, 1, 0, 0, 0);
  ctx.lineWidth = sel ? 2 : 1.3;
  ctx.strokeStyle = color; ctx.fillStyle = color;

  if (sel || lvl) {
    ctx.save();
    ctx.fillStyle = sel ? 'rgba(11,110,143,.18)' : lvl === 'error' ? 'rgba(192,57,43,.22)' : 'rgba(217,130,0,.2)';
    ctx.fillRect(-L / 2 - 6, -T / 2 - 6, L + 12, T + 12);
    ctx.restore();
  }
  ctx.fillStyle = '#fbfbf8';
  ctx.fillRect(-L / 2, -T / 2 - 0.5, L, T + 1);
  ctx.fillStyle = color;

  if (o.kind === 'window') {
    ctx.strokeRect(-L / 2, -T / 2, L, T);
    ctx.beginPath(); ctx.moveTo(-L / 2, -1.2); ctx.lineTo(L / 2, -1.2); ctx.moveTo(-L / 2, 1.2); ctx.lineTo(L / 2, 1.2); ctx.stroke();
  } else if (o.kind === 'passage') {
    ctx.setLineDash([4, 3]); ctx.lineWidth = sel ? 1.6 : 0.9;
    ctx.beginPath(); ctx.moveTo(-L / 2, -T / 2); ctx.lineTo(L / 2, -T / 2); ctx.moveTo(-L / 2, T / 2); ctx.lineTo(L / 2, T / 2); ctx.stroke();
    ctx.setLineDash([]);
  } else if (!hasSwing(o)) {
    // Sürme cam kapı: kısmen örtüşen iki kanat
    ctx.strokeRect(-L / 2, -T / 2, L, T);
    ctx.fillRect(-L / 2, -T * 0.22 - 1, L * 0.55, 2); ctx.fillRect(L / 2 - L * 0.55, T * 0.22 - 1, L * 0.55, 2);
  } else {
    if (o.kind === 'glassDoor') ctx.strokeRect(-L / 2, -T / 2, L, T);
    const hx = o.hinge === 0 ? -L / 2 : L / 2, dir = p.swingDir, along = o.hinge === 0 ? 1 : -1;
    ctx.fillRect(Math.min(hx, hx + along * Math.max(2, 0.04 * s)), dir > 0 ? 0 : -L, Math.max(2, 0.04 * s), L);
    ctx.globalAlpha = sel ? 1 : 0.65;
    if (!simple) {
      ctx.lineWidth = sel ? 1.6 : 0.9;
      ctx.beginPath();
      const a0 = along > 0 ? 0 : Math.PI, a1 = (dir * Math.PI) / 2;
      ctx.arc(hx, 0, L, a0, a1, along * dir < 0);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  if (o.entry && !simple) {
    const out = p.o.side === 'N' || p.o.side === 'W' ? -1 : 1;
    const y = out * (T / 2 + 20);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(-8, y + out * 4); ctx.lineTo(8, y + out * 4); ctx.lineTo(0, y - out * 10); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function roomLabel(ctx, r, area, X, Y, s, heatOn, lvl) {
  const w = r.w * s, d = r.d * s, cx = X(r.x + r.w / 2), cy = Y(r.y + r.d / 2);
  if (w < 34 || d < 22) return;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let size = Math.min(16, Math.max(10, s * 0.28));
  const oneLine = d < 50;
  const text = oneLine ? `${r.name}  ${fmtArea(area)}` : r.name;
  ctx.font = `600 ${size}px ${FONT}`;
  const gap = r.name.lastIndexOf(' ');
  if (!oneLine && gap > 0 && d > 74 && (w - 18) / ctx.measureText(text).width < 0.8) {
    const lines = [r.name.slice(0, gap), r.name.slice(gap + 1)];
    size = Math.min(size, Math.max(8, (size * (w - 16)) / Math.max(...lines.map((t) => ctx.measureText(t).width))));
    ctx.fillStyle = lvl === 'error' ? C.error : INK;
    if (heatOn) { ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineJoin = 'round'; }
    [...lines, fmtArea(area)].forEach((t, i) => {
      ctx.font = `${i < 2 ? 600 : 400} ${i < 2 ? size : size * 0.92}px ${FONT}`;
      if (heatOn) ctx.strokeText(t, cx, cy + (i - 1) * size * 1.2);
      ctx.fillText(t, cx, cy + (i - 1) * size * 1.2);
    });
    if (lvl) badge(ctx, cx, cy - size * 2.5, lvl);
    return;
  }
  const fit = (w - 18) / ctx.measureText(text).width;
  if (fit < 1) { size *= Math.max(fit, 0.55); ctx.font = `600 ${size}px ${FONT}`; }
  if (size < 7.5) return;
  if (heatOn) { ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineJoin = 'round'; }
  const put = (t, y) => { if (heatOn) ctx.strokeText(t, cx, y); ctx.fillText(t, cx, y); };
  ctx.fillStyle = lvl === 'error' ? C.error : INK;
  if (oneLine) { put(text, cy); return; }
  put(r.name, cy - size * 0.62);
  ctx.font = `400 ${Math.max(8.5, size * 0.86)}px ${FONT}`;
  ctx.fillStyle = heatOn ? INK : '#4d5c63';
  put(fmtArea(area), cy + size * 0.55);
  if (s > 42 && d > 96 && w > 90) { ctx.fillStyle = heatOn ? INK : C.dim; put(`${fmtM(r.w)} × ${fmtM(r.d)}`, cy + size * 1.65); }
  if (lvl) badge(ctx, cx, cy - size * 2.1, lvl);
}

function badge(ctx, x, y, lvl) {
  ctx.save();
  ctx.fillStyle = lvl === 'error' ? C.error : '#d98200';
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, y - 9); ctx.lineTo(x + 9.5, y + 7); ctx.lineTo(x - 9.5, y + 7); ctx.closePath(); ctx.stroke(); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillRect(x - 1, y - 3.5, 2, 5.5); ctx.fillRect(x - 1, y + 3.2, 2, 2);
  ctx.restore();
}

function hatch(ctx, x, y, w, h, color) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = 'rgba(192,57,43,.16)'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.globalAlpha = 0.7;
  ctx.beginPath();
  for (let i = -h; i < w; i += 8) { ctx.moveTo(x + i, y + h); ctx.lineTo(x + i + h, y); }
  ctx.stroke(); ctx.restore();
}

/** Dış ölçü zincirleri: üst ve sol cephe + toplam. */
function drawDims(ctx, rooms, X, Y, s) {
  const b = planBounds(rooms);
  const uniq = (a) => [...new Set(a.map(r2))].sort((p, q) => p - q);
  const xs = uniq(rooms.filter((r) => Math.abs(r.y - b.y0) < 0.01).flatMap((r) => [r.x, r.x + r.w]));
  const ys = uniq(rooms.filter((r) => Math.abs(r.x - b.x0) < 0.01).flatMap((r) => [r.y, r.y + r.d]));
  ctx.strokeStyle = C.dim; ctx.fillStyle = '#4d5c63'; ctx.lineWidth = 1;
  ctx.font = `400 11px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  const chain = (pts, off, vertical) => {
    const base = vertical ? X(b.x0) - off : Y(b.y0) - off;
    const P = vertical ? Y : X;
    const seg = (x0, y0, x1, y1) => { ctx.beginPath(); ctx.moveTo(Math.round(x0) + 0.5, Math.round(y0) + 0.5); ctx.lineTo(Math.round(x1) + 0.5, Math.round(y1) + 0.5); ctx.stroke(); };
    if (vertical) seg(base, P(pts[0]), base, P(pts.at(-1))); else seg(P(pts[0]), base, P(pts.at(-1)), base);
    for (const v of pts) { const q = P(v); if (vertical) seg(base - 4, q + 4, base + 4, q - 4); else seg(q - 4, base + 4, q + 4, base - 4); }
    for (let i = 0; i < pts.length - 1; i++) {
      if ((pts[i + 1] - pts[i]) * s < 30) continue;
      const m = P((pts[i] + pts[i + 1]) / 2), txt = fmtM(pts[i + 1] - pts[i]);
      if (vertical) { ctx.save(); ctx.translate(base - 5, m); ctx.rotate(-Math.PI / 2); ctx.fillText(txt, 0, 0); ctx.restore(); } else ctx.fillText(txt, m, base - 5);
    }
  };
  if (xs.length > 2) chain(xs, 34, false);
  if (ys.length > 2) chain(ys, 34, true);
  chain([b.x0, b.x1], xs.length > 2 ? 58 : 34, false);
  chain([b.y0, b.y1], ys.length > 2 ? 58 : 34, true);
}

export function roomHandles(r) {
  const mx = r.x + r.w / 2, my = r.y + r.d / 2, x1 = r.x + r.w, y1 = r.y + r.d;
  return [
    { id: 'NW', x: r.x, y: r.y, cur: 'nwse-resize' }, { id: 'N', x: mx, y: r.y, cur: 'ns-resize' }, { id: 'NE', x: x1, y: r.y, cur: 'nesw-resize' },
    { id: 'E', x: x1, y: my, cur: 'ew-resize' }, { id: 'SE', x: x1, y: y1, cur: 'nwse-resize' }, { id: 'S', x: mx, y: y1, cur: 'ns-resize' },
    { id: 'SW', x: r.x, y: y1, cur: 'nesw-resize' }, { id: 'W', x: r.x, y: my, cur: 'ew-resize' },
  ];
}

function drawRoomSelection(ctx, r, X, Y, s, opt) {
  ctx.strokeStyle = C.select; ctx.lineWidth = 2;
  ctx.strokeRect(X(r.x), Y(r.y), r.w * s, r.d * s);
  for (const h of roomHandles(r)) {
    ctx.fillStyle = '#fff'; ctx.fillRect(X(h.x) - 4.5, Y(h.y) - 4.5, 9, 9);
    ctx.lineWidth = 1.6; ctx.strokeRect(X(h.x) - 4.5, Y(h.y) - 4.5, 9, 9);
  }
  if (opt.measuring) {
    pill(ctx, X(r.x + r.w / 2), Y(r.y) + 18, `${fmtM(r.w)} m`);
    pill(ctx, X(r.x) + 32, Y(r.y + r.d / 2), `${fmtM(r.d)} m`);
  }
}

export function pill(ctx, x, y, text) {
  ctx.font = `600 12px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 14;
  ctx.fillStyle = C.select; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 10, w, 20, 4); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(text, x, y + 0.5);
}

function drawGhost(ctx, g, X, Y, s) {
  if (g.kind === 'room') {
    ctx.fillStyle = g.bad ? 'rgba(192,57,43,.14)' : 'rgba(11,110,143,.14)'; ctx.strokeStyle = g.bad ? C.error : C.select; ctx.lineWidth = 1.6; ctx.setLineDash([6, 4]);
    ctx.fillRect(X(g.x), Y(g.y), g.w * s, g.d * s); ctx.strokeRect(X(g.x), Y(g.y), g.w * s, g.d * s); ctx.setLineDash([]);
    pill(ctx, X(g.x + g.w / 2), Y(g.y + g.d / 2), `${fmtM(g.w)} × ${fmtM(g.d)} m`);
  } else if (g.kind === 'opening') {
    const { wall, t, width } = g;
    ctx.fillStyle = 'rgba(11,110,143,.55)';
    const th = Math.max(wall.t, 0.12) + 0.08;
    if (wall.orient === 'h') ctx.fillRect(X(t - width / 2), Y(wall.c - th / 2), width * s, th * s);
    else ctx.fillRect(X(wall.c - th / 2), Y(t - width / 2), th * s, width * s);
  }
}

/** Ekran isabet testi için: nokta kapı kanadının süpürme alanında mı? */
export function inSwing(p, x, y) {
  if (!hasSwing(p.o)) return false;
  const q = sectorOf(p), dx = x - q.hx, dy = y - q.hy;
  const u = dx * q.ux + dy * q.uy, v = dx * q.vx + dy * q.vy;
  return u >= 0 && v >= 0 && Math.hypot(u, v) <= q.r && (u < 0.12 || Math.hypot(u, v) > q.r - 0.12);
}

/** Yüksek çözünürlüklü PNG için bağımsız tuval üretir. */
export function renderPlanImage(plan, derived, heat, scale = 110) {
  const b = planBounds(plan.rooms), pad = 90;
  const c = document.createElement('canvas');
  c.width = Math.round(b.w * scale + pad * 2); c.height = Math.round(b.d * scale + pad * 2 + 30);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  drawPlan(ctx, plan, derived, { s: scale, ox: pad - b.x0 * scale, oy: pad - b.y0 * scale }, { dims: true, heat, w: c.width, h: c.height });
  ctx.fillStyle = INK; ctx.font = `600 20px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(plan.name, pad, c.height - 26);
  return c;
}
