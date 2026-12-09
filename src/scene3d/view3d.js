/** 3B görünüm: store → mesh/doku güncellemesi, kamera girdisi, etiketler, atmosfer. */
import { planBounds, isOutdoor, isPassable, clamp } from '../core/model.js';
import { netArea } from '../core/walls.js';
import { describe } from '../core/validate.js';
import { sunPosition, sunVector, skyIlluminance, formatHour } from '../sun/solar.js';
import { fmtArea } from '../editor2d/draw2d.js';
import * as M from './math3d.js';
import { createRenderer } from './renderer.js';
import { createOrbit, createWalker } from './cameras.js';
import { buildScene, buildGround, buildSunPath, buildSunBall, buildShafts, passPoint } from './meshBuilder.js';

export function createView3D(canvas, labelLayer, store, sim, { onWalk, onExitWalk }) {
  let renderer;
  try { renderer = createRenderer(canvas); } catch (err) { console.error(err); }
  if (!renderer) return null;

  const orbit = createOrbit(), walker = createWalker(store);
  let scene = null, active = false, raf = 0, last = 0, framed = false;
  let W = 1, H = 1, dpr = 1, quality = 1, shadowDirty = true, streak = 0;
  const stale = { mesh: true, sun: true, date: true, heat: null, light: null };
  const doorAngle = new Map();
  renderer.setMesh('sunball', buildSunBall());

  const walking = () => store.view.camera === 'walk';
  const request = () => { if (active && !raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };

  /** Hareket sırasında kare süresi uzarsa çözünürlüğü düşürür; durunca tam kaliteye döner. */
  function setResolution(q) {
    const w = Math.round(W * dpr * q), h = Math.round(H * dpr * q);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  /* ------------------------------------------------------- sahne güncelleme */
  function rebuild() {
    const walk = walking(), ceiling = walk || store.view.ceiling;
    scene = buildScene(store.plan, store.derived, { cut: ceiling ? Infinity : store.view.cut, ceiling });
    renderer.setMesh('visible', scene.visible); renderer.setMesh('glass', scene.glass); renderer.setMesh('shadow', scene.shadow);
    renderer.dropMeshes('leaf:');
    for (const l of scene.leaves) for (const k of ['mesh', 'glass', 'shadow']) renderer.setMesh(`leaf:${l.id}:${k}`, l[k]);
    const b = planBounds(store.plan.rooms);
    scene.center = [(b.x0 + b.x1) / 2, scene.maxH / 2, (b.y0 + b.y1) / 2];
    scene.radius = Math.hypot(b.w + 1, b.d + 1, scene.maxH + 1) / 2;
    scene.bounds = b;
    renderer.setMesh('ground', buildGround(scene.center[0], scene.center[2], 120));
    if (!framed) { orbit.frame(b, 'iso', W / H); orbit.jump(); framed = true; }
  }

  function refreshSun() {
    const pos = sunPosition(store.sun);
    const vec = sunVector(pos, store.sun.bearing);
    scene.sun = { pos, vec, sky: skyIlluminance(pos.altitude, store.sun.sky) };
    renderer.setMesh('shafts', buildShafts(store.derived, vec), 4);
    if (stale.date) {
      const pts = [];
      for (let q = 0; q < 24 * 6; q++) {
        const h = q / 6, p = sunPosition(store.sun, h);
        if (p.altitude > 0) pts.push({ vec: sunVector(p, store.sun.bearing), major: q % 6 === 0, hour: h });
      }
      scene.path = pts; scene.pathR = scene.radius * 1.45;
      renderer.setMesh('sunpath', buildSunPath(pts, [scene.center[0], 0, scene.center[2]], scene.pathR));
    }
  }

  function sync() {
    if (stale.mesh) { rebuild(); stale.mesh = false; stale.sun = stale.date = true; }
    if (stale.sun) { refreshSun(); stale.sun = stale.date = false; shadowDirty = true; }
    const lm = store.plan.rooms.length ? sim.lightMap : null;
    if (lm && stale.light !== lm) { renderer.setLightMap(lm); stale.light = lm; }
    const heat = sim.heat;
    if (heat && stale.heat !== heat) { renderer.setHeat(heat.canvas); stale.heat = heat; }
  }

  store.on((what) => {
    if (what === 'plan' || what === 'load') stale.mesh = true;
    if (what === 'load') framed = false;
    if (what === 'sun') stale.sun = stale.date = true;
    if (what === 'time') stale.sun = true;
    if (what === 'view') stale.mesh = true;
    request();
  });

  /* ------------------------------------------------------------- atmosfer */
  function atmosphere() {
    const { pos, sky } = scene.sun, a = pos.altitude;
    const day = smooth(-5, 14, a), warm = 1 - smooth(1, 28, a), over = store.sun.sky === 'overcast' ? 1 : store.sun.sky === 'partly' ? 0.45 : 0;
    const sunTint = M.lerp3([1, 0.93, 0.82], [1, 0.5, 0.2], warm * warm);
    const sunCol = M.scale(sunTint, (sky.direct / 127500) * 3.3);
    const blue = M.lerp3([0.50, 0.63, 0.84], [0.70, 0.72, 0.75], over);
    const skyCol = M.add(M.scale(blue, 0.82 * day), [0.035, 0.045, 0.075]);
    const groundCol = M.add(M.scale([0.34, 0.33, 0.30], day * 0.9), [0.02, 0.025, 0.035]);
    const dusk = warm * day * (1 - over);
    const fog = M.add(M.scale(M.lerp3(M.lerp3([0.80, 0.86, 0.90], [0.74, 0.76, 0.78], over), [0.93, 0.66, 0.45], dusk * 0.7), 0.85 * day), [0.02, 0.03, 0.055]);
    const zenith = M.add(M.scale(M.lerp3(M.lerp3([0.28, 0.47, 0.74], [0.62, 0.66, 0.70], over), [0.30, 0.36, 0.56], dusk), 0.85 * day), [0.01, 0.015, 0.035]);
    return { sunCol, skyCol, groundCol, fog, zenith };
  }

  /* ----------------------------------------------------------------- kare */
  function tick(now) {
    raf = 0;
    if (!active) return;
    const ms = now - last, dt = Math.min(0.08, ms / 1000); last = now;
    if (streak > 3 && ms > 34 && ms < 180) quality = Math.max(0.5, quality * 0.92);
    else if (streak > 3 && ms < 19) quality = Math.min(1, quality * 1.01);
    sync();
    const walk = walking();
    let moving = walk ? walker.update(dt, scene.solids) : orbit.update(dt);
    for (const l of scene.leaves) {
      const near = walk && Math.hypot(l.x - walker.state.x, l.z - walker.state.z) < 1.35;
      const goal = store.view.doorsOpen || near ? 1 : 0;
      const cur = doorAngle.get(l.id) ?? (store.view.doorsOpen ? 1 : 0);
      const next = Math.abs(goal - cur) < 0.004 ? goal : cur + (goal - cur) * (1 - Math.exp(-dt * 7));
      if (next !== cur) { moving = true; shadowDirty = true; }
      doorAngle.set(l.id, next);
      l.matrix = l.sliding
        ? M.rotateYAt(l.a0, l.hx - l.axis[0] * l.slide * next, 0, l.hz - l.axis[1] * l.slide * next)
        : M.rotateYAt(l.a0 + l.sweep * next, l.hx, 0, l.hz);
    }
    const again = moving || (walk && walker.keys.size > 0);
    streak = again ? streak + 1 : 0;
    setResolution(again ? quality : 1);
    paint();
    if (again) raf = requestAnimationFrame(tick);
  }

  function paint() {
    const walk = walking(), cam = walk ? walker : orbit;
    const eye = cam.eye(), view = cam.view(eye);
    const fov = walk ? (W < H ? 1.35 : 1.15) : 0.7;
    const proj = M.perspective(fov, W / H, walk ? 0.04 : 0.3, 260);
    const { sun } = scene, up = sun.vec[1] > 0;
    const heat = sim.heat, lm = stale.light;
    const showPath = store.view.sunPath && !walk && store.ui.mode === 'sun';
    const ballPos = M.add([scene.center[0], 0, scene.center[2]], M.scale(sun.vec, scene.pathR));
    const r = scene.radius * 0.05, ball = M.identity();
    ball[0] = ball[5] = ball[10] = r; ball[12] = ballPos[0]; ball[13] = ballPos[1]; ball[14] = ballPos[2];
    const vp = renderer.render({
      eye, view, proj, center: scene.center, radius: scene.radius, sunDir: sun.vec, ...atmosphere(),
      lightRect: lm ? [lm.rect.x, lm.rect.y, lm.rect.w, lm.rect.d] : [0, 0, 1, 1],
      heatRect: heat ? [heat.rect.x, heat.rect.y, heat.rect.w, heat.rect.d] : [0, 0, 1, 1],
      heatMix: heat ? 0.88 : 0, exposure: walk ? 1.12 : 0.95, indoorBoost: walk ? 1.2 : 1.1,
      leaves: scene.leaves, shadowDirty, sunPath: showPath, sunBall: up ? ball : null, sunDisc: walk || !showPath,
      shafts: store.view.shafts ? (walk ? 0.022 : 0.042) * clamp(sun.sky.direct / 60000, 0, 1) : 0,
    });
    shadowDirty = false;
    drawLabels(vp, walk);
  }

  /* ------------------------------------------------------------- etiketler */
  const pool = [];
  function drawLabels(vp, walk) {
    let n = 0;
    const taken = [];
    const hits = (x, y, w, h) => taken.some((t) => Math.abs(t.x - x) < (t.w + w) / 2 && Math.abs(t.y - y) < (t.h + h) / 2);
    const put = (p, cls, title, sub) => {
      const q = M.project(vp, p, W, H);
      if (!q || q.x < -60 || q.x > W + 60 || q.y < -30 || q.y > H + 30) return;
      if (cls === 'room') {
        // Üst üste binerse önce ayrıntı satırı, sonra etiketin kendisi gizlenir
        const wide = Math.max(title.length * 7.2, sub.length * 6) + 14, slim = title.length * 7.2 + 14;
        if (hits(q.x, q.y, wide, 38)) { sub = ''; if (hits(q.x, q.y, slim, 22)) return; }
        taken.push({ x: q.x, y: q.y, w: sub ? wide : slim, h: sub ? 38 : 22 });
      }
      let el = pool[n];
      if (!el) { el = document.createElement('div'); el.append(document.createElement('b'), document.createElement('span')); labelLayer.append(el); pool.push(el); }
      n++;
      el.className = `lbl ${cls}`;
      if (el.firstChild.textContent !== title) el.firstChild.textContent = title;
      if (el.lastChild.textContent !== (sub ?? '')) el.lastChild.textContent = sub ?? '';
      el.style.transform = `translate(${q.x.toFixed(1)}px, ${q.y.toFixed(1)}px) translate(-50%, -50%)`;
      el.hidden = false;
    };
    const { derived, plan, view } = store;
    const b = scene.bounds, cx = scene.center[0], cz = scene.center[2];
    if (view.labels && !walk) {
      for (const r of [...plan.rooms].sort((p, q) => q.w * q.d - p.w * p.d)) {
        const exits = new Set(derived.openings.filter((p) => isPassable(p.o) && p.fits && p.neg && p.pos && (p.neg === r.id || p.pos === r.id)).map((p) => (p.neg === r.id ? p.pos : p.neg))).size;
        put([r.x + r.w / 2, view.ceiling && !isOutdoor(r) ? r.h + 0.3 : 0.05, r.y + r.d / 2], 'room', r.name, `${fmtArea(netArea(r, derived.walls))} · ${exits} geçiş`);
      }
    }
    if (view.labels && walk) {
      const room = walker.currentRoom();
      if (room) for (const p of derived.openings) {
        if (!isPassable(p.o) || !p.fits || (p.neg !== room.id && p.pos !== room.id)) continue;
        const other = derived.byId.get(p.neg === room.id ? p.pos : p.neg), [x, z] = passPoint(p);
        const inner = (p.pos === room.id ? 1 : -1) * 0.14;
        put([p.orient === 'h' ? x : x + inner, Math.min(p.o.height + 0.14, p.wall.h - 0.1), p.orient === 'h' ? z + inner : z], 'exit',
          other ? other.name : describe(p, () => '').trim(), other ? fmtArea(netArea(other, derived.walls)) : '');
      }
    }
    if (!walk) {
      const R = Math.hypot(b.w, b.d) / 2 + 2.2;
      for (const [t, az] of [['K', 0], ['D', 90], ['G', 180], ['B', 270]]) {
        const a = ((az - store.sun.bearing) * Math.PI) / 180;
        put([cx + Math.sin(a) * R, -0.1, cz - Math.cos(a) * R], az === 0 ? 'compass north' : 'compass', t);
      }
      if (view.sunPath && store.ui.mode === 'sun') for (const p of scene.path) {
        if (p.major && p.hour % 3 === 0) put([cx + p.vec[0] * scene.pathR * 1.05, p.vec[1] * scene.pathR * 1.05, cz + p.vec[2] * scene.pathR * 1.05], 'hour', formatHour(p.hour));
      }
    }
    for (let i = n; i < pool.length; i++) pool[i].hidden = true;
    if (walk) onWalk?.(walker);
  }

  /* ---------------------------------------------------------------- girdi */
  const pointers = new Map();
  let drag = null;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus({ preventScroll: true });
    if (document.pointerLockElement !== canvas) canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag = { x: e.clientX, y: e.clientY, moved: 0, pan: e.button !== 0 || e.shiftKey, touch: e.pointerType !== 'mouse' };
    if (pointers.size === 2) drag.pinch = pinch();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (document.pointerLockElement === canvas) { walker.look(e.movementX * 0.0024, -e.movementY * 0.0024); request(); return; }
    if (!drag || !pointers.has(e.pointerId)) return;
    const dx = e.clientX - pointers.get(e.pointerId).x, dy = e.clientY - pointers.get(e.pointerId).y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (walking()) walker.look(-dx * 0.0045, dy * 0.0045);
    else if (pointers.size === 2) {
      const p = pinch();
      orbit.zoom(drag.pinch.d / p.d); orbit.pan(p.x - drag.pinch.x, p.y - drag.pinch.y, H);
      drag.pinch = p;
    } else if (drag.pan) orbit.pan(dx, dy, H);
    else orbit.rotate(dx, dy);
    request();
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    // Yürürken tıklama: fareyi kilitle (tarayıcı izin vermezse sürükleyerek bakmak çalışmaya devam eder)
    if (drag && e.type === 'pointerup' && walking() && drag.moved < 4 && !drag.touch && document.pointerLockElement !== canvas) {
      try { canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* desteklenmiyor */ }
    }
    if (!pointers.size) drag = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (!walking()) { orbit.zoom(Math.exp(e.deltaY * 0.0011)); request(); } }, { passive: false });
  const pinch = () => { const [a, b] = [...pointers.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };

  const WALK_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight']);
  const typing = (e) => e.target.closest?.('input, select, textarea');
  window.addEventListener('keydown', (e) => {
    if (!active || !walking() || typing(e) || e.ctrlKey || e.metaKey) return;
    if (e.code === 'Escape') { onExitWalk?.(); return; }
    if (WALK_KEYS.has(e.code)) { walker.keys.add(e.code); e.preventDefault(); request(); }
  });
  window.addEventListener('keyup', (e) => walker.keys.delete(e.code));
  window.addEventListener('blur', () => walker.keys.clear());

  new ResizeObserver(() => {
    const b = canvas.getBoundingClientRect();
    if (!b.width || !b.height) return;
    W = b.width; H = b.height; dpr = Math.min(1.5, window.devicePixelRatio || 1);
    setResolution(1);
    if (active) { cancelAnimationFrame(raf); last = performance.now(); tick(last); }
  }).observe(canvas);

  return {
    request, walker,
    setActive(v) { active = v; if (v) request(); else { cancelAnimationFrame(raf); raf = 0; walker.stop(); } },
    setCamera(mode) {
      if (mode === 'walk') walker.spawn(); else { walker.stop(); if (document.pointerLockElement === canvas) document.exitPointerLock(); }
      store.setView({ camera: mode });
      canvas.focus({ preventScroll: true });
    },
    goTo(id) { const r = walker.goTo(id); request(); return r; },
    preset(name) { orbit.frame(scene?.bounds ?? planBounds(store.plan.rooms), name, W / H); request(); },
    zoom(f) { orbit.zoom(f); request(); },
    /** Tuval arabelleği korunmadığından çizim ve kopyalama aynı görevde yapılır. */
    snapshot(cb) { setResolution(1); sync(); for (const l of scene.leaves) l.matrix ??= M.rotateYAt(l.a0, l.hx, 0, l.hz); paint(); canvas.toBlob(cb, 'image/png'); },
  };
}

const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
