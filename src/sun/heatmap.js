/** Analiz ızgaralarını renk haritasına (2D tuval + 3B doku) ve ortam ışığı dokusuna çevirir. */
import { planBounds, clamp } from '../core/model.js';

const PX = 16;            // metre başına texel
export const LIGHT_PAD = 1;

/** Koyudan açığa tek yönlü artan parlaklık: karanlık → gün ışığı. */
const STOPS = [[0, 46, 44, 78], [0.25, 112, 68, 92], [0.5, 196, 98, 66], [0.75, 238, 160, 50], [1, 255, 232, 150]];

export function ramp(t) {
  const v = clamp(t, 0, 1);
  for (let i = 1; i < STOPS.length; i++) {
    if (v <= STOPS[i][0]) {
      const a = STOPS[i - 1], b = STOPS[i], f = (v - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
    }
  }
  return STOPS.at(-1).slice(1);
}
export const rampCss = (t) => `rgb(${ramp(t).map(Math.round).join(',')})`;
export const rampGradient = () => `linear-gradient(90deg, ${STOPS.map((s) => `rgb(${s[1]},${s[2]},${s[3]}) ${s[0] * 100}%`).join(', ')})`;

const LOG_LO = Math.log(30), LOG_HI = Math.log(3000);
export const HEAT_MODES = {
  lux: {
    label: 'Anlık aydınlık', unit: 'lux', norm: (v) => (Math.log(Math.max(v, 1)) - LOG_LO) / (LOG_HI - LOG_LO),
    ticks: [[30, '30'], [100, '100'], [300, '300'], [1000, '1.000'], [3000, '3.000+']], format: (v) => `${fmtLux(v)} lux`,
  },
  sun: {
    label: 'Günlük güneş süresi', unit: 'saat', norm: (v) => v / 6,
    ticks: [[0, '0'], [1.5, '1,5'], [3, '3'], [4.5, '4,5'], [6, '6+ saat']], format: (v) => `${v.toLocaleString('tr-TR')} saat güneş`,
  },
  df: {
    label: 'Gün ışığı faktörü', unit: '%', norm: (v) => Math.sqrt(v / 0.08),
    ticks: [[0, '%0'], [0.005, '%0,5'], [0.02, '%2'], [0.045, '%4,5'], [0.08, '%8+']], format: (v) => `%${(v * 100).toFixed(1).replace('.', ',')} gün ışığı faktörü`,
  },
};

export function fmtLux(v) {
  const r = v >= 1000 ? Math.round(v / 100) * 100 : v >= 100 ? Math.round(v / 10) * 10 : Math.round(v);
  return r.toLocaleString('tr-TR');
}

export function heatField(mode, grid, moment, day) {
  if (mode === 'lux') return moment.rooms.get(grid.room.id)?.lux;
  if (mode === 'sun') return day.rooms.get(grid.room.id)?.sunCells;
  return grid.df;
}

/** @returns {{canvas, rect:{x,y,w,d}}} plan koordinatlarında yerleştirilecek renkli görüntü */
export function buildHeatCanvas(analysis, mode, moment, day, canvas = document.createElement('canvas')) {
  const b = planBounds(analysis.rooms.map((g) => g.room));
  canvas.width = Math.max(1, Math.round(b.w * PX));
  canvas.height = Math.max(1, Math.round(b.d * PX));
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(canvas.width, canvas.height);
  const { norm } = HEAT_MODES[mode];
  for (const g of analysis.rooms) {
    const field = heatField(mode, g, moment, day);
    if (!field) continue;
    const t = Float32Array.from(field, norm);
    eachTexel(g.room, b.x0, b.y0, canvas.width, canvas.height, (px, py, u, v) => {
      const c = ramp(bilinear(t, g.nx, g.ny, u, v));
      const k = (py * canvas.width + px) * 4;
      img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; img.data[k + 3] = 255;
    });
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, rect: { x: b.x0, y: b.y0, w: b.w, d: b.d } };
}

/**
 * 3B ortam ışığı dokusu. R: √DF, G: odaya giren güneş oranı (sıcak yansıma), B: köşe karartması.
 * Dış alan tam aydınlık (255) kalır.
 */
export function buildLightMap(analysis, moment) {
  const b = planBounds(analysis.rooms.map((g) => g.room));
  const x0 = b.x0 - LIGHT_PAD, y0 = b.y0 - LIGHT_PAD;
  const w = Math.round((b.w + 2 * LIGHT_PAD) * PX), h = Math.round((b.d + 2 * LIGHT_PAD) * PX);
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 255; data[i + 1] = 0; data[i + 2] = 255; data[i + 3] = 255; }
  for (const g of analysis.rooms) {
    const enc = Float32Array.from(g.df, (v) => Math.sqrt(Math.min(1, v)) * 255);
    const lit = g.outdoor ? 0 : Math.min(255, (moment.rooms.get(g.room.id)?.litFrac ?? 0) * 700);
    const { room } = g;
    eachTexel(room, x0, y0, w, h, (px, py, u, v) => {
      const k = (py * w + px) * 4;
      data[k] = bilinear(enc, g.nx, g.ny, u, v);
      data[k + 1] = lit;
      const dx = Math.min(u, 1 - u) * room.w, dy = Math.min(v, 1 - v) * room.d;
      data[k + 2] = g.outdoor ? 255 : 255 * ao(dx) * ao(dy);
    });
  }
  return { data, w, h, rect: { x: x0, y: y0, w: w / PX, d: h / PX } };
}

const ao = (d) => 0.72 + 0.28 * Math.min(1, Math.max(0, d - 0.06) / 0.55) ** 0.6;

function eachTexel(room, x0, y0, w, h, fn) {
  const px0 = Math.max(0, Math.round((room.x - x0) * PX)), px1 = Math.min(w, Math.round((room.x + room.w - x0) * PX));
  const py0 = Math.max(0, Math.round((room.y - y0) * PX)), py1 = Math.min(h, Math.round((room.y + room.d - y0) * PX));
  for (let py = py0; py < py1; py++) for (let px = px0; px < px1; px++) fn(px, py, (px + 0.5 - px0) / (px1 - px0), (py + 0.5 - py0) / (py1 - py0));
}

function bilinear(f, nx, ny, u, v) {
  const x = clamp(u * nx - 0.5, 0, nx - 1), y = clamp(v * ny - 0.5, 0, ny - 1);
  const i = Math.min(nx - 2, Math.floor(x)), j = Math.min(ny - 2, Math.floor(y));
  const a = x - i, b = y - j, k = j * nx + i;
  return (f[k] * (1 - a) + f[k + 1] * a) * (1 - b) + (f[k + nx] * (1 - a) + f[k + nx + 1] * a) * b;
}

/** İmleç altındaki hücre değeri. */
export function sampleField(grid, field, x, y) {
  const i = clamp(Math.floor((x - grid.room.x) / grid.cw), 0, grid.nx - 1);
  const j = clamp(Math.floor((y - grid.room.y) / grid.ch), 0, grid.ny - 1);
  return field[j * grid.nx + i];
}
