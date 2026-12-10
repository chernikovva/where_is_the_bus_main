// Геометрия: работим в метри в локална равнинна проекция около България.
// За разстояния до няколкостотин километра грешката е под 1%, което е напълно достатъчно.

const LAT0 = 42.7;
export const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180);
export const KY = 110540;

export const toXY = (lon, lat) => [lon * KX, lat * KY];
export const toLonLat = (x, y) => [x / KX, y / KY];

export function cumulative(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
}

export function pointAt(pts, cum, d) {
  if (d <= 0) return pts[0];
  const total = cum[cum.length - 1];
  if (d >= total) return pts[pts.length - 1];
  let lo = 1, hi = cum.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid + 1; else hi = mid; }
  const i = lo, t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])];
}

// Проекция на точка върху линия: разстояние по линията (along) и отклонение (offset)
export function project(pts, cum, p) {
  let best = { along: 0, offset: Infinity };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L2 = dx * dx + dy * dy;
    let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = a[0] + t * dx, qy = a[1] + t * dy;
    const off = Math.hypot(p[0] - qx, p[1] - qy);
    if (off < best.offset) best = { along: cum[i - 1] + t * Math.sqrt(L2), offset: off };
  }
  return best;
}

// Проекция на спирка по трасето, само напред от предишната спирка. Важно за кръгови линии
// (напр. „Лозенец => Младост 4 => Лозенец“), където трасето минава два пъти покрай едни и същи улици:
// взима първото място напред, което е близо до спирката, а не най-близкото изобщо.
export function projectForward(pts, cum, p, from = 0, near = 45, look = 400) {
  let best = null, good = null;
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] < from) continue;
    const a = pts[i - 1], b = pts[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
    const tmin = L ? Math.max(0, (from - cum[i - 1]) / L) : 0;
    let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
    t = Math.max(tmin, Math.min(1, t));
    const off = Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
    const along = cum[i - 1] + t * L;
    if (!best || off < best.offset) best = { along, offset: off };
    if (good) { if (along > good.limit) break; if (off < good.offset) Object.assign(good, { along, offset: off }); }
    else if (off < near) good = { along, offset: off, limit: along + look };
  }
  return good ? { along: good.along, offset: good.offset } : best || { along: from, offset: Infinity };
}

export function gaussian(rng, sigma) {
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

export const clock = sec => {
  const s = Math.round(sec), h = Math.floor(s / 3600) % 24, m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, "0")}`;
};
export const parseClock = str => { const [h, m] = str.split(":").map(Number); return h * 3600 + m * 60; };

// Подготвя линия за изчисления: точки в метри, позиции на спирките по трасето
// и обичайно време между спирките (без официално разписание: по средна скорост за вида линия).
export const NOMINAL = {
  "градска": { speed: 6.0, dwell: 20, headway: 12 * 60 },
  "извънградска": { speed: 11, dwell: 30, headway: 40 * 60 },
  "извънградска/друга": { speed: 9, dwell: 25, headway: 30 * 60 },
  "международна": { speed: 17, dwell: 60, headway: 120 * 60 },
  "трамвай": { speed: 5.5, dwell: 20, headway: 10 * 60 },
  "тролейбус": { speed: 5.5, dwell: 20, headway: 12 * 60 },
  "метро": { speed: 9.5, dwell: 25, headway: 6 * 60 }
};

export function prepareRoute(r) {
  const pts = r.geom.map(([lon, lat]) => toXY(lon, lat));
  const cum = cumulative(pts);
  const total = cum[cum.length - 1];
  const nom = NOMINAL[r.kind] || NOMINAL["извънградска/друга"];
  let last = 0;
  const stops = r.stops.map((s, i) => {
    let along = projectForward(pts, cum, toXY(s.lon, s.lat), last).along;
    if (along < last) along = last;          // спирките винаги вървят напред по трасето
    last = along;
    return { name: s.n, lat: s.lat, lon: s.lon, along, idx: i };
  });
  stops.forEach((s, i) => { s.offset = s.along / nom.speed + nom.dwell * Math.max(0, i - 1); });
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { ...r, pts, cum, total, stops, departures: [], minutes: stops[stops.length - 1].offset / 60, nominal: nom,
    bbox: [Math.min(...xs) - 200, Math.min(...ys) - 200, Math.max(...xs) + 200, Math.max(...ys) + 200] };
}
