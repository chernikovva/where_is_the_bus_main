// Междуградски линии с официално разписание, които ги няма в OpenStreetMap и в Националната точка за достъп.
// Източник на часовете: сайтът на Община Бургас за транспорта (transportburgas.bg), страница „Бургас – Созопол“.
// Трасето е по пътя (OSRM) между автогарите; междинни спирки са спирките от OpenStreetMap, които са на самия път.
// Пуска се веднъж: node tools/official-lines.js  → записва data-official/burgas-sozopol.json
import fs from "node:fs";

const SOURCE = "https://www.transportburgas.bg/bg/разписание-бургас-созопол";
const ENDS = [{ n: "Автогара Юг (Бургас)", lat: 42.49039, lon: 27.47363 }, { n: "Созопол Автогара", lat: 42.42086, lon: 27.69304 }];
// спирки от OpenStreetMap наблизо; влизат само ако са до 35 м от пътя
const CANDIDATES = [
  { n: "Пода", lat: 42.44238, lon: 27.47156 }, { n: "Пода", lat: 42.4422, lon: 27.4716 },
  { n: "Кв. Крайморие", lat: 42.44534, lon: 27.48753 }, { n: "Крайморие, Христо Арнаудов", lat: 42.44423, lon: 27.48436 },
  { n: "Черноморец (разклон)", lat: 42.42794, lon: 27.54648 }, { n: "Черноморец (разклон)", lat: 42.42834, lon: 27.54466 },
  { n: "Златна рибка", lat: 42.40806, lon: 27.67445 }, { n: "Златна рибка", lat: 42.4079, lon: 27.67422 }
];
// часове от официалното разписание; * = през Равадиново (около 10 минути по-дълго)
const T = {
  "Бургасбус": {
    weekday: { from: "06:00* 07:00 08:00 09:00 10:00 11:00 12:00 13:00* 14:00 15:00 16:00 17:00 18:00* 19:00 20:00", back: "06:00 07:00 08:00 09:00 10:00 11:00 12:00 13:00 14:00 15:00 16:00 17:00 18:00 19:00 21:00" },
    weekend: { from: "06:00* 07:00 08:00 11:00 13:00* 14:00 16:00 17:00 18:00* 19:00 20:00", back: "07:00 08:00 09:00 12:00 14:00 15:00 17:00 18:00 19:00 20:00 21:00" }
  },
  "Созополбус": {
    weekday: { from: "06:30 07:30 08:30 09:30 10:30 11:30 12:30 13:30 14:30 15:30 16:30 17:30 18:30 19:30", back: "06:30 07:30 08:30 09:30 10:30 11:30 12:30 13:30 14:30 15:30 16:30 17:30 18:30 19:30" },
    weekend: { from: "06:30 08:30 10:30 12:30 14:30 16:30 18:30", back: "07:30 09:30 11:30 13:30 15:30 17:30 19:30" }
  }
};

async function road(a, b) {
  const r = await fetch(`https://routing.openstreetmap.de/routed-car/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson`, { headers: { "User-Agent": "KadeEReysat/1.0" } });
  const j = await r.json();
  return { geom: j.routes[0].geometry.coordinates, s: j.routes[0].duration, m: j.routes[0].distance };
}
async function line(from, to) {
  const g = await road(from, to);
  const geom = g.geom.map(([x, y]) => [+x.toFixed(5), +y.toFixed(5)]);
  const KX = 81800, KY = 110540, cum = [0];
  for (let i = 1; i < geom.length; i++) cum.push(cum[i - 1] + Math.hypot((geom[i][0] - geom[i - 1][0]) * KX, (geom[i][1] - geom[i - 1][1]) * KY));
  const proj = s => {
    let best = [1e9, 0];
    for (let i = 1; i < geom.length; i++) {
      const [ax, ay] = geom[i - 1], [bx, by] = geom[i], dx = (bx - ax) * KX, dy = (by - ay) * KY, L2 = dx * dx + dy * dy;
      let t = L2 ? (((s.lon - ax) * KX) * dx + ((s.lat - ay) * KY) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
      const d = Math.hypot((s.lon - ax) * KX - t * dx, (s.lat - ay) * KY - t * dy);
      if (d < best[0]) best = [d, cum[i - 1] + t * Math.sqrt(L2)];
    }
    return best;
  };
  const seen = new Set();
  const mid = CANDIDATES.map(s => ({ s, p: proj(s) })).filter(x => x.p[0] < 35 && x.p[1] > 300 && x.p[1] < cum.at(-1) - 300).sort((a, b) => a.p[1] - b.p[1]).filter(x => !seen.has(x.s.n) && seen.add(x.s.n));
  const stops = [from, ...mid.map(x => x.s), to], along = [0, ...mid.map(x => x.p[1]), cum.at(-1)];
  // време на автобуса: времето с кола × 1,15, разпределено по разстоянието, + 1 минута на спирка
  const total = g.s * 1.15 / 60;
  return { geom, stops, offsets: along.map((a, i) => Math.round(total * a / along.at(-1)) + i), km: g.m / 1000 };
}
const there = await line(ENDS[0], ENDS[1]), back = await line(ENDS[1], ENDS[0]);
const common = { kind: "извънградска", network: "Автогара Юг, сектор 5", operator: "Бургасбус, Созополбус", source: SOURCE };
const out = {
  source: SOURCE, note: "Официално разписание на Община Бургас; трасе по пътя; спирки от OpenStreetMap.",
  lines: [
    { id: "OFF-BS", ref: "", name: "Бургас – Созопол", ...common, geom: there.geom, stops: there.stops, offsets: there.offsets },
    { id: "OFF-SB", ref: "", name: "Созопол – Бургас", ...common, geom: back.geom, stops: back.stops, offsets: back.offsets }
  ],
  timetable: T
};
fs.mkdirSync(new URL("../data-official/", import.meta.url), { recursive: true });
fs.writeFileSync(new URL("../data-official/burgas-sozopol.json", import.meta.url), JSON.stringify(out));
for (const l of out.lines) console.log(`${l.name}: ${l.stops.map(s => s.n).join(" → ")}; ${l.offsets.at(-1)} мин`);
console.log(`Дължина: ${there.km.toFixed(1)} км`);
