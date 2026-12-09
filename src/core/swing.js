/** Kapı kanadının süpürdüğü çeyrek daire ile ilgili geometri. */

/** Çözümlenmiş açıklıktan menteşe noktası ve süpürme yönlerini çıkarır. */
export function sectorOf(p) {
  const hingeT = p.o.hinge === 0 ? p.t0 : p.t1;
  const along = p.o.hinge === 0 ? 1 : -1;
  return makeSector(p.orient, p.c, hingeT, along, p.swingDir, p.o.width);
}

export function makeSector(orient, c, hingeT, along, dir, r) {
  return orient === 'h'
    ? { hx: hingeT, hy: c, ux: along, uy: 0, vx: 0, vy: dir, r }
    : { hx: c, hy: hingeT, ux: 0, uy: along, vx: dir, vy: 0, r };
}

function contains(s, x, y) {
  const dx = x - s.hx, dy = y - s.hy;
  const u = dx * s.ux + dy * s.uy, v = dx * s.vx + dy * s.vy;
  return u > 0.02 && v > 0.02 && u * u + v * v < (s.r - 0.02) ** 2;
}

/** İki süpürme alanı kesişiyor mu? (örnekleme ile) */
export function sectorsOverlap(a, b) {
  if (Math.hypot(a.hx - b.hx, a.hy - b.hy) > a.r + b.r) return false;
  for (const [s, q] of [[a, b], [b, a]]) {
    for (let i = 1; i <= 5; i++) {
      const rr = (s.r * i) / 5;
      for (let j = 0; j <= 6; j++) {
        const th = (j / 6) * (Math.PI / 2);
        const cu = Math.cos(th) * rr, cv = Math.sin(th) * rr;
        if (contains(q, s.hx + s.ux * cu + s.vx * cv, s.hy + s.uy * cu + s.vy * cv)) return true;
      }
    }
  }
  return false;
}
