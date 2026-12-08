// Пешеходни отсечки по истински улици и тротоари (заобикаля сгради, огради, реки).
// Ползва безплатната пешеходна услуга на OpenStreetMap Германия (FOSSGIS, routing.openstreetmap.de).
// Резултатите се пазят в паметта, за да не се пита два пъти за едно и също.
// Ако услугата не отговори до 3 секунди, остава правата линия, както досега.
const URL = "https://routing.openstreetmap.de/routed-foot/route/v1/driving/";
const UA = { "User-Agent": "KadeEReysat/1.0 (NOIT demo)" };
const cache = new Map();
const MAX = 3000;
let running = 0;
const queue = [];
const slot = () => new Promise(r => (running < 4 ? (running++, r()) : queue.push(r)));
const free = () => { const n = queue.shift(); n ? n() : running--; };

async function footPath(a, b) {
  const key = `${a[0].toFixed(5)},${a[1].toFixed(5)};${b[0].toFixed(5)},${b[1].toFixed(5)}`;
  if (cache.has(key)) return cache.get(key);
  await slot();
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 3000);
    const r = await fetch(`${URL}${key}?overview=full&geometries=geojson`, { headers: UA, signal: ctl.signal });
    clearTimeout(tm);
    if (!r.ok) return null;
    const j = await r.json();
    const rt = j.routes?.[0];
    if (j.code !== "Ok" || !rt) return null;
    const out = { geom: rt.geometry.coordinates.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]), m: Math.round(rt.distance) };
    if (cache.size > MAX) cache.delete(cache.keys().next().value);
    cache.set(key, out);
    return out;
  } catch { return null; } finally { free(); }
}

// заменя правите линии на пешеходните участъци с път по улиците и обновява времето
export async function walkPaths(options, speed) {
  const jobs = [];
  for (const o of options) for (const l of o.legs) {
    if (l.type !== "walk" || l.m < 40 || l.geom.length < 2) continue;
    jobs.push(footPath(l.geom[0], l.geom[l.geom.length - 1]).then(p => {
      if (!p || p.m > l.m * 3 + 300) return; // явно странен резултат: оставяме правата линия
      const old = l.mins;
      l.geom = [l.geom[0], ...p.geom, l.geom[l.geom.length - 1]];
      l.m = p.m;
      l.mins = Math.max(1, Math.round(p.m / speed / 60));
      l.streets = true;
      o.mins += l.mins - old;
    }));
  }
  await Promise.all(jobs);
  return options;
}
