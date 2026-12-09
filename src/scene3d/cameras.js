/** Serbest (orbit) ve iç gezinme (birinci şahıs) kameraları. */
import * as M from './math3d.js';
import { clamp, roomAt } from '../core/model.js';
import { findRoute } from '../core/validate.js';
import { passPoint } from './meshBuilder.js';

const EYE = 1.62, RADIUS = 0.22;

export function createOrbit() {
  const cur = { target: [0, 0.6, 0], yaw: 0.6, pitch: 0.85, dist: 20 };
  const goal = structuredClone(cur);
  return {
    cur, goal,
    rotate(dx, dy) { goal.yaw -= dx * 0.006; goal.pitch = clamp(goal.pitch + dy * 0.006, 0.04, Math.PI / 2 - 0.001); },
    pan(dx, dy, h) {
      const k = (goal.dist * 2 * Math.tan(0.35)) / h, c = Math.cos(goal.yaw), s = Math.sin(goal.yaw);
      const fy = dy / Math.max(0.35, Math.sin(goal.pitch));
      goal.target[0] += (-dx * c - fy * s) * k; goal.target[2] += (dx * s - fy * c) * k;
    },
    zoom(f) { goal.dist = clamp(goal.dist * f, 2.5, 90); },
    frame(bounds, preset, aspect = 1.6) {
      const size = Math.max(bounds.w / Math.min(aspect, 1.7), bounds.d, 4);
      goal.target = [(bounds.x0 + bounds.x1) / 2, 0.4, (bounds.y0 + bounds.y1) / 2];
      const P = { iso: [0.5, 0.98, 1.95], top: [0, Math.PI / 2 - 0.001, 1.75], front: [0, 0.16, 2.1] }[preset];
      [goal.yaw, goal.pitch] = P; goal.dist = size * P[2] + 2;
    },
    jump() { Object.assign(cur, structuredClone(goal)); },
    update(dt) {
      const k = 1 - Math.exp(-dt * 11);
      cur.target = M.lerp3(cur.target, goal.target, k);
      for (const p of ['yaw', 'pitch', 'dist']) cur[p] += (goal[p] - cur[p]) * k;
      return Math.abs(goal.yaw - cur.yaw) + Math.abs(goal.pitch - cur.pitch) + Math.abs(goal.dist - cur.dist) + Math.hypot(...M.sub(goal.target, cur.target)) > 0.002;
    },
    eye() {
      const { target: t, yaw, pitch, dist } = cur, c = Math.cos(pitch);
      return [t[0] + dist * c * Math.sin(yaw), t[1] + dist * Math.sin(pitch), t[2] + dist * c * Math.cos(yaw)];
    },
    view(eye) { return M.lookAt(eye, cur.target, cur.pitch > 1.5 ? [-Math.sin(cur.yaw), 0, -Math.cos(cur.yaw)] : [0, 1, 0]); },
  };
}

export function createWalker(store) {
  const s = { x: 0, z: 0, yaw: 0, pitch: -0.12, vx: 0, vz: 0, y: EYE };
  const keys = new Set();
  let route = null;

  function spawn() {
    const { openings, byId } = store.derived;
    const entry = openings.find((p) => p.o.entry && p.fits);
    route = null; s.vx = s.vz = 0; s.pitch = -0.12;
    if (entry) {
      const inward = entry.inward;
      const [px, pz] = passPoint(entry);
      const room = byId.get(entry.o.roomId);
      const depth = Math.min(0.9, (entry.orient === 'h' ? room.d : room.w) / 2);
      if (entry.orient === 'h') { s.x = px; s.z = pz + inward * depth; s.yaw = inward > 0 ? Math.PI : 0; } else { s.x = px + inward * depth; s.z = pz; s.yaw = inward > 0 ? Math.PI / 2 : -Math.PI / 2; }
    } else if (store.plan.rooms.length) {
      const r = store.plan.rooms.reduce((m, q) => (q.w * q.d > m.w * m.d ? q : m));
      s.x = r.x + r.w / 2; s.z = r.y + r.d / 2;
    }
  }

  const currentRoom = () => roomAt(store.plan.rooms, s.x, s.z);

  /** Kapılardan geçen rota kurar. Dönüş: 'ok' | 'here' | 'none' */
  function goTo(roomId) {
    const { byId, openings } = store.derived, target = byId.get(roomId), from = currentRoom();
    if (!target) return 'none';
    const center = [target.x + target.w / 2, target.y + target.d / 2];
    if (from?.id === roomId) { route = [center]; return 'here'; }
    const steps = from && findRoute(store.plan.rooms, openings, from.id, roomId);
    if (!steps) { [s.x, s.z] = center; route = null; return 'none'; }
    route = [];
    let cur = from.id;
    for (const { p, to } of steps) {
      const dir = p.neg === cur ? 1 : -1, [x, z] = passPoint(p), q = 0.42;
      route.push(p.orient === 'h' ? [x, z - dir * q] : [x - dir * q, z], p.orient === 'h' ? [x, z + dir * q] : [x + dir * q, z]);
      cur = to;
    }
    route.push(center);
    return 'ok';
  }

  function collide(solids) {
    for (let it = 0; it < 3; it++) for (const [x0, z0, x1, z1] of solids) {
      const cx = clamp(s.x, x0, x1), cz = clamp(s.z, z0, z1), dx = s.x - cx, dz = s.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= RADIUS * RADIUS) continue;
      if (d2 > 1e-9) { const d = Math.sqrt(d2), k = (RADIUS - d) / d; s.x += dx * k; s.z += dz * k; } else {
        const o = [[s.x - x0, -1, 0], [x1 - s.x, 1, 0], [s.z - z0, 0, -1], [z1 - s.z, 0, 1]].reduce((m, q) => (q[0] < m[0] ? q : m));
        s.x += o[1] * (o[0] + RADIUS); s.z += o[2] * (o[0] + RADIUS);
      }
    }
  }

  function update(dt, solids) {
    const has = (...k) => k.some((q) => keys.has(q));
    const fwd = (has('KeyW', 'ArrowUp') ? 1 : 0) - (has('KeyS', 'ArrowDown') ? 1 : 0);
    const str = (has('KeyD') ? 1 : 0) - (has('KeyA') ? 1 : 0);
    const turn = (has('ArrowRight', 'KeyE') ? 1 : 0) - (has('ArrowLeft', 'KeyQ') ? 1 : 0);
    s.yaw += turn * dt * 1.9;
    if (fwd || str) route = null;
    if (route?.length) {
      const [tx, tz] = route[0], dx = tx - s.x, dz = tz - s.z, d = Math.hypot(dx, dz);
      if (d < 0.06) { route.shift(); if (!route.length) route = null; } else {
        const want = Math.atan2(dx, -dz), diff = Math.atan2(Math.sin(want - s.yaw), Math.cos(want - s.yaw));
        if (d > 0.15) s.yaw += diff * (1 - Math.exp(-dt * 5));
        s.pitch += (-0.12 - s.pitch) * (1 - Math.exp(-dt * 2));
        const step = Math.min(d, dt * 2.1 * Math.max(0.25, Math.cos(Math.min(Math.abs(diff), 1.4))));
        s.x += (dx / d) * step; s.z += (dz / d) * step;
      }
      s.vx = s.vz = 0;
    } else {
      const len = Math.hypot(fwd, str) || 1, sp = has('ShiftLeft', 'ShiftRight') ? 3.6 : 1.9;
      const wx = ((Math.sin(s.yaw) * fwd + Math.cos(s.yaw) * str) / len) * sp, wz = ((-Math.cos(s.yaw) * fwd + Math.sin(s.yaw) * str) / len) * sp;
      const k = 1 - Math.exp(-dt * 12);
      s.vx += (wx - s.vx) * k; s.vz += (wz - s.vz) * k;
      const n = Math.max(1, Math.ceil((Math.hypot(s.vx, s.vz) * dt) / 0.1));
      for (let i = 0; i < n; i++) { s.x += (s.vx * dt) / n; s.z += (s.vz * dt) / n; collide(solids); }
    }
    const ground = currentRoom() ? 0 : -0.15;
    s.y += (ground + EYE - s.y) * (1 - Math.exp(-dt * 10));
    return !!route || !!turn || Math.hypot(s.vx, s.vz) > 0.01;
  }

  return {
    state: s, keys, spawn, goTo, update, currentRoom,
    stop() { route = null; keys.clear(); },
    get walking() { return !!route; },
    look(dx, dy) { s.yaw += dx; s.pitch = clamp(s.pitch + dy, -1.35, 1.35); },
    eye: () => [s.x, s.y, s.z],
    view(eye) { const c = Math.cos(s.pitch); return M.lookAt(eye, [eye[0] + Math.sin(s.yaw) * c, eye[1] + Math.sin(s.pitch), eye[2] - Math.cos(s.yaw) * c]); },
  };
}
