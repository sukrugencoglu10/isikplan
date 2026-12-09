/** 2D plan editörü: seçim, sürükleme, yapışma, boyutlandırma, açıklık yerleştirme. */
import { r2, clamp, planBounds, roomAt, OPENING_KINDS, ROOM_TYPES, MIN_ROOM } from '../core/model.js';
import { nearestWall } from '../core/walls.js';
import * as act from '../core/actions.js';
import { drawPlan, roomHandles, inSwing } from './draw2d.js';

const SNAP_PX = 9;
const GRID = 0.05;
const snapGrid = (v) => r2(Math.round(v / GRID) * GRID);

export function createEditor2D(canvas, store, { getHeat, onHover, onOverlay }) {
  const ctx = canvas.getContext('2d');
  const cam = { s: 50, ox: 0, oy: 0 };
  let W = 0, H = 0, dpr = 1, frame = 0, fitted = false, active = true;
  let hover = null, drag = null, guides = null, ghost = null, spaceDown = false;
  const pointers = new Map();

  const toPlan = (e) => {
    const b = canvas.getBoundingClientRect();
    const px = e.clientX - b.left, py = e.clientY - b.top;
    return { px, py, x: (px - cam.ox) / cam.s, y: (py - cam.oy) / cam.s };
  };

  function resize() {
    const b = canvas.getBoundingClientRect();
    if (!b.width || !b.height) return;
    const first = !W;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!first) { cam.ox += (b.width - W) / 2; cam.oy += (b.height - H) / 2; }
    W = b.width; H = b.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    if (first || !fitted) fit();
    draw();
  }

  function fit() {
    if (!W) return;
    // Üstte araç çubuğu ve ölçü zincirleri, altta (varsa) zaman çubuğu için pay
    const b = planBounds(store.plan.rooms), pad = W < 600 ? 40 : 84, top = W < 600 ? 80 : 150, bottom = store.ui.mode === 'plan' ? 40 : 110;
    cam.s = clamp(Math.min((W - pad * 2) / b.w, (H - top - bottom) / b.d), 8, 140);
    cam.ox = W / 2 - ((b.x0 + b.x1) / 2) * cam.s + (W < 600 ? 0 : 14);
    cam.oy = (H + top - bottom) / 2 - ((b.y0 + b.y1) / 2) * cam.s;
    fitted = true;
    request();
  }

  function zoomAt(px, py, f) {
    const s = clamp(cam.s * f, 8, 260);
    cam.ox = px - ((px - cam.ox) / cam.s) * s;
    cam.oy = py - ((py - cam.oy) / cam.s) * s;
    cam.s = s;
    request();
  }

  const request = () => { if (!frame && active) frame = requestAnimationFrame(draw); };

  function draw() {
    cancelAnimationFrame(frame); frame = 0;
    if (!W || !active) return;
    const editing = store.ui.mode === 'plan';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPlan(ctx, store.plan, store.derived, cam, {
      w: W, h: H, grid: true, dims: store.view.dims && W > 600, issues: editing, hover: editing ? hover : null,
      selection: editing ? store.ui.selection : null, heat: getHeat(),
      guides, ghost, measuring: drag?.type === 'resize' || drag?.type === 'room',
    });
    onOverlay?.(overlayRect());
  }

  /** Seçili öğenin ekran dikdörtgeni (yüzen araç çubuğu için). */
  function overlayRect() {
    if (store.ui.mode !== 'plan' || drag) return null;
    const r = store.selectedRoom;
    if (r) return { x: (r.x + r.w / 2) * cam.s + cam.ox, y: r.y * cam.s + cam.oy, y2: (r.y + r.d) * cam.s + cam.oy };
    const s = store.ui.selection;
    const p = s?.kind === 'opening' && store.derived.openings.find((q) => q.o.id === s.id);
    if (!p) return null;
    const half = (p.orient === 'v' ? p.o.width / 2 : 0.2) * cam.s;
    const up = p.orient === 'h' && p.swingDir === -1 && p.o.kind === 'door' ? p.o.width * cam.s : 0;
    return { x: p.x * cam.s + cam.ox, y: p.y * cam.s + cam.oy - Math.max(half, up), y2: p.y * cam.s + cam.oy + half };
  }

  /* ------------------------------------------------------------ isabet */
  function hitOpening(x, y) {
    const tol = Math.max(0.12, 8 / cam.s);
    const test = (p) => {
      const t = p.orient === 'h' ? x : y, s = p.orient === 'h' ? y : x;
      return t > p.t0 - 0.03 && t < p.t1 + 0.03 && Math.abs(s - p.c) < Math.max(p.t / 2, tol);
    };
    const all = store.derived.openings;
    const sel = store.ui.selection?.kind === 'opening' && all.find((p) => p.o.id === store.ui.selection.id);
    if (sel && test(sel)) return sel;
    return all.find(test) ?? all.find((p) => inSwing(p, x, y)) ?? null;
  }
  function hitHandle(px, py) {
    const r = store.selectedRoom;
    if (!r) return null;
    return roomHandles(r).find((h) => Math.abs(h.x * cam.s + cam.ox - px) < 9 && Math.abs(h.y * cam.s + cam.oy - py) < 9) ?? null;
  }

  /* ------------------------------------------------------------ yapışma */
  function snapTargets(exceptId) {
    const xs = new Set(), ys = new Set();
    for (const r of store.plan.rooms) if (r.id !== exceptId) { xs.add(r.x); xs.add(r2(r.x + r.w)); ys.add(r.y); ys.add(r2(r.y + r.d)); }
    return { xs: [...xs], ys: [...ys] };
  }
  function snapValue(cands, list, free) {
    if (free) return null;
    let best = null, bd = SNAP_PX / cam.s;
    for (const c of cands) for (const v of list) { const d = Math.abs(c.v - v); if (d < bd) { bd = d; best = { at: v, shift: v - c.v }; } }
    return best;
  }
  function snapRect(x, y, w, d, exceptId, free) {
    const t = snapTargets(exceptId);
    const sx = snapValue([{ v: x }, { v: x + w }], t.xs, free), sy = snapValue([{ v: y }, { v: y + d }], t.ys, free);
    guides = [...(sx ? [{ x: sx.at }] : []), ...(sy ? [{ y: sy.at }] : [])];
    return { x: r2(sx ? x + sx.shift : free ? x : snapGrid(x)), y: r2(sy ? y + sy.shift : free ? y : snapGrid(y)) };
  }
  function snapPoint(x, y, free) {
    const t = snapTargets(null);
    const sx = snapValue([{ v: x }], t.xs, free), sy = snapValue([{ v: y }], t.ys, free);
    return { x: r2(sx ? sx.at : snapGrid(x)), y: r2(sy ? sy.at : snapGrid(y)) };
  }

  const wallFilter = (kind) => (w) => (kind === 'passage' ? true : w.kind !== 'railing');
  const openingTool = () => (Object.hasOwn(OPENING_KINDS, store.ui.tool) ? store.ui.tool : null);

  /* ------------------------------------------------------------ olaylar */
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    const m = toPlan(e);
    pointers.set(e.pointerId, m);
    if (pointers.size === 2) { startPinch(); return; }
    const pan = e.button === 1 || e.button === 2 || spaceDown || store.ui.mode !== 'plan';
    if (pan) { drag = { type: 'pan', px: m.px, py: m.py, ox: cam.ox, oy: cam.oy }; canvas.style.cursor = 'grabbing'; return; }
    if (e.button !== 0) return;

    const tool = openingTool();
    if (tool) {
      const near = nearestWall(store.derived.walls, m.x, m.y, 0.7, wallFilter(tool));
      if (near) {
        act.addOpening(store, tool, near.wall, near.t);
        ghost = null;
        if (!e.shiftKey) store.setUi({ tool: 'select' });
      }
      return;
    }
    if (store.ui.tool === 'room') { const p = snapPoint(m.x, m.y, e.altKey); drag = { type: 'draw', x: p.x, y: p.y }; return; }

    const handle = hitHandle(m.px, m.py);
    if (handle) { store.beginGesture(); drag = { type: 'resize', id: store.selectedRoom.id, h: handle.id }; return; }
    const op = hitOpening(m.x, m.y);
    if (op) { store.select('opening', op.o.id); store.beginGesture(); drag = { type: 'opening', id: op.o.id, grab: (op.orient === 'h' ? m.x : m.y) - op.mid, px: m.px, py: m.py, moved: false }; return; }
    // Seçili oda üst üste binmede öncelikli
    const sel = store.selectedRoom;
    const room = sel && roomAt([sel], m.x, m.y) ? sel : roomAt(store.plan.rooms, m.x, m.y);
    if (room) { store.select('room', room.id); store.beginGesture(); drag = { type: 'room', id: room.id, gx: m.x - room.x, gy: m.y - room.y, px: m.px, py: m.py, moved: false }; return; }
    store.select(null);
    drag = { type: 'pan', px: m.px, py: m.py, ox: cam.ox, oy: cam.oy };
    canvas.style.cursor = 'grabbing';
  });

  canvas.addEventListener('pointermove', (e) => {
    const m = toPlan(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, m);
    if (drag?.type === 'pinch') { movePinch(); return; }
    if (!drag) { idleHover(m); onHover?.(m, e); return; }
    const free = e.altKey;
    switch (drag.type) {
      case 'pan': cam.ox = drag.ox + m.px - drag.px; cam.oy = drag.oy + m.py - drag.py; request(); break;
      case 'room': {
        if (!drag.moved && Math.hypot(m.px - drag.px, m.py - drag.py) < 4) return;
        drag.moved = true;
        const r = store.plan.rooms.find((q) => q.id === drag.id);
        const p = snapRect(m.x - drag.gx, m.y - drag.gy, r.w, r.d, r.id, free);
        if (p.x !== r.x || p.y !== r.y) store.edit((pl) => { const q = pl.rooms.find((k) => k.id === drag.id); q.x = p.x; q.y = p.y; }, { auto: true });
        else request();
        break;
      }
      case 'resize': {
        const t = snapTargets(drag.id);
        guides = [];
        store.edit((pl) => {
          const r = pl.rooms.find((q) => q.id === drag.id);
          for (const c of drag.h) {
            const horiz = c === 'N' || c === 'S', raw = horiz ? m.y : m.x;
            const s = snapValue([{ v: raw }], horiz ? t.ys : t.xs, free || store.view.linkWalls);
            if (s) guides.push(horiz ? { y: s.at } : { x: s.at });
            act.moveEdge(pl.rooms, r, c, s ? s.at : snapGrid(raw), store.view.linkWalls && !e.shiftKey);
          }
        }, { auto: true });
        break;
      }
      case 'opening': {
        if (!drag.moved && Math.hypot(m.px - drag.px, m.py - drag.py) < 4) return;
        drag.moved = true;
        const o = store.plan.openings.find((q) => q.id === drag.id);
        if (!o) return;
        const near = nearestWall(store.derived.walls, m.x, m.y, 1.2, wallFilter(o.kind));
        if (near) act.moveOpening(store, drag.id, near.wall, snapGrid(near.t - drag.grab));
        break;
      }
      case 'draw': {
        const p = snapPoint(m.x, m.y, free);
        ghost = { kind: 'room', x: Math.min(p.x, drag.x), y: Math.min(p.y, drag.y), w: Math.abs(p.x - drag.x), d: Math.abs(p.y - drag.y) };
        ghost.bad = ghost.w < MIN_ROOM || ghost.d < MIN_ROOM;
        request();
        break;
      }
    }
  });

  const finish = (e) => {
    pointers.delete(e.pointerId);
    if (!drag) return;
    const d = drag;
    drag = null; guides = null;
    canvas.style.cursor = '';
    if (d.type === 'draw') {
      if (ghost && !ghost.bad) { act.addRoom(store, store.ui.drawType || 'yatak', { x: r2(ghost.x), y: r2(ghost.y), w: r2(ghost.w), d: r2(ghost.d) }); store.setUi({ tool: 'select' }); }
      ghost = null;
    }
    if (d.type === 'room' || d.type === 'resize' || d.type === 'opening') store.endGesture();
    request();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('pointerleave', () => { if (!drag) { hover = null; ghost = null; onHover?.(null); request(); } });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const m = toPlan(e);
    zoomAt(m.px, m.py, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });

  function startPinch() {
    if (drag && ['room', 'resize', 'opening'].includes(drag.type)) store.cancelGesture();
    const [a, b] = [...pointers.values()];
    drag = { type: 'pinch', dist: Math.hypot(a.px - b.px, a.py - b.py), mx: (a.px + b.px) / 2, my: (a.py + b.py) / 2 };
  }
  function movePinch() {
    if (pointers.size < 2) return;
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.px - b.px, a.py - b.py), mx = (a.px + b.px) / 2, my = (a.py + b.py) / 2;
    cam.ox += mx - drag.mx; cam.oy += my - drag.my;
    zoomAt(mx, my, dist / drag.dist);
    Object.assign(drag, { dist, mx, my });
  }

  function idleHover(m) {
    if (store.ui.mode !== 'plan') { canvas.style.cursor = 'grab'; return; }
    const tool = openingTool();
    if (tool) {
      const near = nearestWall(store.derived.walls, m.x, m.y, 0.7, wallFilter(tool));
      const width = OPENING_KINDS[tool].width;
      ghost = near ? { kind: 'opening', wall: near.wall, width: Math.min(width, near.wall.len - 0.16), t: clamp(near.t, Math.min(near.wall.a + width / 2 + 0.08, (near.wall.a + near.wall.b) / 2), Math.max(near.wall.b - width / 2 - 0.08, (near.wall.a + near.wall.b) / 2)) } : null;
      canvas.style.cursor = near ? 'copy' : 'not-allowed';
      request(); return;
    }
    ghost = null;
    if (store.ui.tool === 'room') { canvas.style.cursor = 'crosshair'; return; }
    const handle = hitHandle(m.px, m.py);
    const op = !handle && hitOpening(m.x, m.y);
    const room = !handle && !op && roomAt(store.plan.rooms, m.x, m.y);
    const next = op ? { kind: 'opening', id: op.o.id } : room ? { kind: 'room', id: room.id } : null;
    canvas.style.cursor = spaceDown ? 'grab' : handle ? handle.cur : op || room ? 'move' : 'default';
    if (next?.id !== hover?.id) { hover = next; request(); }
  }

  /** Paletten sürüklenen oda: ekranda hayalet göster / bırak. */
  function dragNew(type, e, drop) {
    const b = canvas.getBoundingClientRect();
    const inside = e.clientX > b.left && e.clientX < b.right && e.clientY > b.top && e.clientY < b.bottom;
    const t = ROOM_TYPES[type], m = toPlan(e);
    if (!inside) { ghost = null; guides = null; request(); return false; }
    const p = snapRect(m.x - t.w / 2, m.y - t.d / 2, t.w, t.d, null, e.altKey);
    if (drop) { ghost = null; guides = null; act.addRoom(store, type, p); return true; }
    ghost = { kind: 'room', ...p, w: t.w, d: t.d };
    request();
    return true;
  }

  window.addEventListener('keydown', (e) => { if (e.code === 'Space' && e.target === canvas) { spaceDown = true; e.preventDefault(); canvas.style.cursor = 'grab'; } });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; canvas.style.cursor = ''; } });
  new ResizeObserver(resize).observe(canvas);

  return {
    request, fit, dragNew,
    setActive(v) { active = v; if (v) { resize(); request(); } },
    zoom: (f) => zoomAt(W / 2, H / 2, f),
    cancel() {
      if (drag && ['room', 'resize', 'opening'].includes(drag.type)) store.cancelGesture();
      drag = null; ghost = null; guides = null; request();
    },
  };
}
