// Междуградски линии от Автогара Юг (Бургас) на юг: Приморско, Китен, Лозенец, Царево.
// Източник на часовете: Бургасбус ЕООД (burgasbus.info), страници „Бургас – Приморско“ и „Бургас – Царево“.
// Публикувани са само тръгванията от Бургас; обратните линии се показват без разписание.
// Трасето е по пътя (OSRM); спирките са автогарите от OpenStreetMap или центърът на селото, прилепен към пътя.
// Пуска се веднъж: node tools/official-lines-south.js  → записва data-official/burgas-south.json
import fs from "node:fs";

const SRC_PR = "https://burgasbus.info/burgasbus/?page_id=392";
const SRC_TS = "https://burgasbus.info/burgasbus/?page_id=368";
const S = {
  yug: { n: "Автогара Юг (Бургас)", lat: 42.49039, lon: 27.47363 },
  rosen: { n: "Росен", lat: 42.38603, lon: 27.56641, snap: true },
  veselie: { n: "Веселие", lat: 42.32678, lon: 27.6209, snap: true },
  yasna: { n: "Ясна поляна", lat: 42.28129, lon: 27.61364, snap: true },
  primorsko: { n: "Приморско, Автогара", lat: 42.26665, lon: 27.74588 },
  kiten: { n: "Китен, Автогара", lat: 42.23467, lon: 27.77097 },
  lozenets: { n: "Лозенец", lat: 42.20885, lon: 27.80682, snap: true },
  tsarevo: { n: "Царево", lat: 42.17028, lon: 27.84829, snap: true }
};

async function road(pts) {
  const r = await fetch(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${pts.map(p => `${p.lon},${p.lat}`).join(";")}?overview=full&geometries=geojson`, { headers: { "User-Agent": "KadeEReysat/1.0" } });
  const j = await r.json();
  if (j.code !== "Ok") throw new Error(j.code);
  return { geom: j.routes[0].geometry.coordinates.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]), legs: j.routes[0].legs.map(l => ({ s: l.duration, m: l.distance })), snapped: j.waypoints.map(w => w.location) };
}
async function line(id, name, stops, extra) {
  const g = await road(stops);
  const st = stops.map((s, i) => s.snap ? { n: s.n, lat: +g.snapped[i][1].toFixed(5), lon: +g.snapped[i][0].toFixed(5) } : { n: s.n, lat: s.lat, lon: s.lon });
  const offsets = [0]; let t = 0;
  g.legs.forEach(l => { t += l.s * 1.15 / 60 + 1; offsets.push(Math.round(t)); });
  const km = g.legs.reduce((a, l) => a + l.m, 0) / 1000;
  return { id, ref: "", name, kind: "извънградска", geom: g.geom, stops: st, offsets, km: +km.toFixed(1), ...extra };
}

const viaVes = [S.yug, S.rosen, S.veselie, S.yasna, S.primorsko];
const coast = [S.yug, S.primorsko, S.kiten, S.lozenets, S.tsarevo];
const coastVes = [S.yug, S.rosen, S.veselie, S.yasna, S.primorsko, S.kiten, S.lozenets, S.tsarevo];
const pr = { network: "Автогара Юг, сектор 6", operator: "М-БУС", source: SRC_PR };
const ts = { network: "Автогара Юг, сектор 6", operator: "М-БУС, Царевобус Експрес 2000", source: SRC_TS };
const lines = [
  await line("OFF-PR", "Бургас – Веселие – Приморско", viaVes, { ...pr, dir: "from", tt: "pr" }),
  await line("OFF-PRR", "Приморско – Веселие – Бургас", [...viaVes].reverse(), { ...pr, dir: "back", tt: "pr" }),
  await line("OFF-TS", "Бургас – Приморско – Китен – Царево", coast, { ...ts, dir: "from", tt: "ts" }),
  await line("OFF-TSR", "Царево – Китен – Приморско – Бургас", [...coast].reverse(), { ...ts, dir: "back", tt: "ts" }),
  await line("OFF-TSV", "Бургас – Веселие – Приморско – Царево", coastVes, { ...ts, dir: "from", tt: "tsv" })
];
// @15 = само в понеделник и петък (1 = понеделник … 5 = петък)
const timetables = {
  pr: { "М-БУС": { weekday: { from: "12:30" }, weekend: { from: "12:30" } } },
  ts: {
    "М-БУС": { weekday: { from: "07:00" }, weekend: { from: "07:00" } },
    "Царевобус Експрес 2000": { weekday: { from: "13:00 15:30@15" } }
  },
  tsv: { "М-БУС": { weekday: { from: "14:45" }, weekend: { from: "14:45" } } }
};
const out = { source: SRC_TS, name: "Бургас – Приморско – Царево", note: "Официални разписания на Бургасбус ЕООД (burgasbus.info); трасе по пътя; спирки от OpenStreetMap.", star: { extra: 0, label: "" }, lines, timetables };
fs.writeFileSync(new URL("../data-official/burgas-south.json", import.meta.url), JSON.stringify(out));
for (const l of lines) console.log(`${l.name}: ${l.stops.map(s => s.n).join(" → ")}; ${l.offsets.at(-1)} мин, ${l.km} км`);
