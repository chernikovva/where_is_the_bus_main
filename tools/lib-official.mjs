// Общи функции за сглобяване на междуградски линии с официални разписания (data-official/*.json, формат v2).
// Спирка → координати: автогарата на града (STATIONS) или центърът на селището (public/data/settlements.json),
// прилепен към пътя от OSRM. Трасето е по пътищата (routing.openstreetmap.de), опростено до ~25 м.
import fs from "node:fs";

const ROOT = new URL("../", import.meta.url);
const SETTL = JSON.parse(fs.readFileSync(new URL("public/data/settlements.json", ROOT), "utf8"));

// автогари в големите градове (от OpenStreetMap и данните на Националната точка за достъп)
export const STATIONS = {
  "софия": { n: "София, Централна автогара", lat: 42.7095, lon: 23.322 },
  "варна": { n: "Варна, Автогара", lat: 43.2155, lon: 27.8968 },
  "пловдив": { n: "Пловдив, Автогара Юг", lat: 42.1354, lon: 24.7442 },
  "пловдив север": { n: "Пловдив, Автогара Север", lat: 42.1649, lon: 24.7368 },
  "бургас": { n: "Бургас, Автогара Юг", lat: 42.49039, lon: 27.47363 },
  "бургас юг": { n: "Бургас, Автогара Юг", lat: 42.49039, lon: 27.47363 },
  "бургас запад": { n: "Бургас, Автогара Запад", lat: 42.503, lon: 27.4581 },
  "стара загора": { n: "Стара Загора, Автогара", lat: 42.4199, lon: 25.6326 },
  "велико търново": { n: "Велико Търново, Автогара Запад", lat: 43.0725, lon: 25.5996 },
  "плевен": { n: "Плевен, Автогара", lat: 43.4201, lon: 24.6155 },
  "сливен": { n: "Сливен, Автогара", lat: 42.6748, lon: 26.3254 },
  "ямбол": { n: "Ямбол, Автогара", lat: 42.4808, lon: 26.5068 },
  "чирпан": { n: "Чирпан, Автогара", lat: 42.2014, lon: 25.3385 },
  "силистра": { n: "Силистра, Автогара", lat: 44.1146, lon: 27.2513 },
  "карлово": { n: "Карлово, Автогара", lat: 42.6414, lon: 24.8008 },
  "добрич": { n: "Добрич, Автогара", lat: 43.5691, lon: 27.8389 },
  // курортите не са отделни селища в списъка: автогарите им от OpenStreetMap
  "слънчев бряг": { n: "к.к. Слънчев бряг, Автогара", lat: 42.69123, lon: 27.70649 },
  "созопол": { n: "Созопол, Автогара", lat: 42.42086, lon: 27.69304 },
  "поморие": { n: "Поморие, Автогара", lat: 42.5585, lon: 27.6427 },
  "приморско": { n: "Приморско, Автогара", lat: 42.26665, lon: 27.74588 },
  "китен": { n: "Китен, Автогара", lat: 42.23467, lon: 27.77097 },
  "несебър": { n: "Несебър, Стар град", lat: 42.65864, lon: 27.73026 },
  "равда": { n: "Равда център", lat: 42.6445, lon: 27.67799 },
  "ахелой": { n: "Ахелой", lat: 42.64642, lon: 27.65056 }
};

const norm = s => s.toLowerCase().replace(/ё/g, "е").replace(/["„“”]/g, "").replace(/\s+/g, " ").trim();
// име от разписанието → чисто име на селище (без автогара, сектор, скоби)
export function cleanName(raw) {
  let s = raw.replace(/\(.*?\)/g, " ").replace(/\s[–-]\s.*$/, "").replace(/автогара.*$/i, "").replace(/^(гр|с|к\.к|кк)\.\s*/i, "");
  return s.replace(/\s+/g, " ").trim();
}
const junction = s => /^р\.\s*|\sр\.$|^разклон/i.test(s.trim());
const BG = SETTL.map(x => ({ ...x, k: norm(x.n) }));
function candidates(name) {
  const q = norm(cleanName(name));
  if (!q || junction(name)) return [];
  let c = BG.filter(x => x.k === q);
  if (!c.length && /\./.test(q)) {
    // съкращения: „Д. Церовене“ → Долно Церовене, „Мин.бани“ → Минерални бани
    const parts = q.replace(/\./g, ". ").split(/\s+/).filter(Boolean);
    c = BG.filter(x => { const w = x.k.split(" "); return w.length === parts.length && parts.every((p, i) => p.endsWith(".") ? w[i].startsWith(p.slice(0, -1)) : w[i] === p); });
  }
  return c;
}
const km = (a, b) => Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 111 * Math.cos(a.lat * Math.PI / 180));
// region: предпочитана област (напр. „Бургас“) за селища с еднакви имена
export function geocode(names, region = null) {
  const out = names.map(n => {
    const st = STATIONS[norm(n)] || STATIONS[norm(cleanName(n))];
    if (st) return { ...st, sure: true };
    const c = candidates(n);
    if (!c.length) return null;
    if (c.length === 1) return { n: c[0].n, lat: c[0].lat, lon: c[0].lon, sure: true };
    return { cands: region ? (c.filter(x => x.o === region).length ? c.filter(x => x.o === region) : c) : c };
  });
  // неясните: най-близкото до съседните сигурни спирки
  for (let pass = 0; pass < 2; pass++) out.forEach((o, i) => {
    if (!o || !o.cands) return;
    const nb = [];
    for (let j = i - 1; j >= 0; j--) if (out[j]?.sure) { nb.push(out[j]); break; }
    for (let j = i + 1; j < out.length; j++) if (out[j]?.sure) { nb.push(out[j]); break; }
    if (!nb.length && pass === 0) return;
    // по-близо до съседните спирки; при равенство — по-голямото селище (град)
    // градът се предпочита, освен ако селото със същото име е много по-близо (3 пъти)
    const best = o.cands.map(c => ({ c, d: nb.reduce((a, b) => a + km(c, b), 0) * (c.t === "гр." ? 0.33 : 1) - Math.log10((c.p || 0) + 1) })).sort((a, b) => a.d - b.d)[0].c;
    out[i] = { n: best.n, lat: best.lat, lon: best.lon, sure: true };
  });
  const res = out.map(o => (o && o.sure ? { n: o.n, lat: o.lat, lon: o.lon } : null));
  // спирка, която дава голяма обиколка (грешно разпознато име), се маха
  for (let changed = true; changed;) {
    changed = false;
    const idx = res.map((p, i) => p ? i : -1).filter(i => i >= 0);
    for (let k = 1; k < idx.length - 1; k++) {
      const a = res[idx[k - 1]], b = res[idx[k]], c = res[idx[k + 1]];
      if (km(a, b) + km(b, c) > 2.2 * km(a, c) + 25) { res[idx[k]] = null; changed = true; break; }
    }
  }
  return res;
}

// Дъглас–Пойкер в метри
function simplify(pts, tol = 25) {
  if (pts.length < 3) return pts;
  const KX = 111320 * Math.cos(pts[0][1] * Math.PI / 180), KY = 110540;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const ax = pts[a][0] * KX, ay = pts[a][1] * KY, bx = pts[b][0] * KX, by = pts[b][1] * KY, dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] * KX - ax) * dy - (pts[i][1] * KY - ay) * dx) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const cacheFile = new URL("tools/.osrm-cache.json", ROOT);
const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, "utf8")) : {};
export function saveCache() { fs.writeFileSync(cacheFile, JSON.stringify(cache)); }
export async function road(pts) {
  const key = pts.map(p => `${p.lon.toFixed(4)},${p.lat.toFixed(4)}`).join(";");
  if (cache[key]) return cache[key];
  for (let k = 0; k < 4; k++) {
    try {
      const r = await fetch(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${key}?overview=full&geometries=geojson`, { headers: { "User-Agent": "KadeEReysat/1.0 (school project)" } });
      const j = await r.json();
      if (j.code !== "Ok") return null;
      const out = { geom: simplify(j.routes[0].geometry.coordinates).map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]), legs: j.routes[0].legs.map(l => [Math.round(l.duration), Math.round(l.distance)]), snapped: j.waypoints.map(w => [+w.location[0].toFixed(5), +w.location[1].toFixed(5)]) };
      cache[key] = out; await sleep(400); return out;
    } catch { await sleep(2000 * (k + 1)); }
  }
  return null;
}

const toMin = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
/**
 * Една линия: stops = [{ n, lat, lon, snap? }], trips = [{ t: "HH:MM", d: "1111100", times?: [мин от началото или null за всяка спирка] }]
 * Връща обект за data-official (v2) или null, ако няма път.
 */
export async function buildLine({ id, name, operator, network, source, kind = "извънградска", stops, trips, prices }) {
  const g = await road(stops);
  if (!g) return null;
  const st = stops.map((s, i) => s.snap ? { n: s.n, lat: g.snapped[i][1], lon: g.snapped[i][0] } : { n: s.n, lat: s.lat, lon: s.lon });
  // ориентировъчни минути по пътя: кола × 1,15 + 1 мин на спирка
  const est = [0]; let acc = 0;
  g.legs.forEach(([s]) => { acc += s * 1.15 / 60 + 1; est.push(acc); });
  const tr = trips.map(t => {
    const sc = t.s ? { s: 1 } : {};
    if (!t.times) return { t: t.t, d: t.d, o: est.map(Math.round), ...sc };
    // известните часове се пазят, между тях се разпределя по пътя
    const o = t.times.slice();
    // час, по който автобусът би карал над 110 км/ч от предишната спирка, е грешка в източника: пропуска се
    const dist = [0]; g.legs.forEach(([, m]) => dist.push(dist.at(-1) + m));
    for (let i = 1, last = 0; i < o.length - 1; i++) if (o[i] != null) { if (o[i] - o[last] <= 0 || (dist[i] - dist[last]) / 1000 / ((o[i] - o[last]) / 60) > 110) o[i] = null; else last = i; }
    { const n = o.length - 1, prevK = o.slice(0, n).map((v, i) => v == null ? -1 : i).filter(i => i >= 0).at(-1) ?? 0;
      if (o[n] != null && (o[n] - o[prevK] <= 0 || (dist[n] - dist[prevK]) / 1000 / ((o[n] - o[prevK]) / 60) > 110)) for (let i = 1; i <= n; i++) o[i] = null; }
    const known = o.map((v, i) => v == null ? -1 : i).filter(i => i >= 0);
    if (!known.length || known[0] !== 0) { o[0] = 0; known.unshift(0); }
    for (let i = 0; i < o.length; i++) if (o[i] == null) {
      const a = known.filter(k => k < i).at(-1), b = known.find(k => k > i);
      o[i] = b == null ? o[a] + (est[i] - est[a]) : o[a] + (o[b] - o[a]) * (est[i] - est[a]) / ((est[b] - est[a]) || 1);
    }
    return { t: t.t, d: t.d, o: o.map(Math.round), ...sc };
  });
  const km = g.legs.reduce((a, l) => a + l[1], 0) / 1000;
  return { id, ref: "", name, kind, operator, network, source, geom: g.geom, stops: st, km: +km.toFixed(1), trips: tr, ...(prices && prices.some(x => x != null) ? { prices } : {}) };
}
export { toMin };
