// Междуградски линии от Автогара Юг (Бургас) на север: Поморие, Несебър, Слънчев бряг.
// Източник на часовете: Бургасбус ЕООД (burgasbus.info), страници „Бургас – Поморие“ и „Бургас – Несебър – Слънчев бряг“.
// Трасето е по пътя (OSRM) през спирките в реда от разписанието; спирките са от OpenStreetMap, а
// „кв. Сарафово“ и „Несебър, нов град“ са поставени на пътя (точката, до която OSRM прилепва).
// Пуска се веднъж: node tools/official-lines-north.js  → записва data-official/burgas-north.json
import fs from "node:fs";

const SRC_SB = "https://burgasbus.info/burgasbus/?page_id=358";
const SRC_PO = "https://burgasbus.info/burgasbus/?page_id=373";
const S = {
  yug: { n: "Автогара Юг (Бургас)", lat: 42.49039, lon: 27.47363 },
  sarafovo: { n: "кв. Сарафово", lat: 42.5617, lon: 27.5215, snap: true },
  pomorie: { n: "Поморие, Автогара", lat: 42.5585, lon: 27.6427 },
  kableshkovo: { n: "Каблешково", lat: 42.65849, lon: 27.57053 },
  aheloy: { n: "Ахелой", lat: 42.64642, lon: 27.65056 },
  ravda: { n: "Равда център", lat: 42.6445, lon: 27.67799 },
  nesOld: { n: "Несебър, Стар град", lat: 42.65864, lon: 27.73026 },
  nesNew: { n: "Несебър, нов град", lat: 42.6627, lon: 27.7110, snap: true },
  sb: { n: "к.к. Слънчев бряг, Автогара", lat: 42.69123, lon: 27.70649 }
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
  // време на автобуса: времето с кола × 1,15 + 1 минута на спирка
  const offsets = [0]; let t = 0;
  g.legs.forEach((l, i) => { t += l.s * 1.15 / 60 + 1; offsets.push(Math.round(t)); });
  const km = g.legs.reduce((a, l) => a + l.m, 0) / 1000;
  return { id, ref: "", name, kind: "извънградска", geom: g.geom, stops: st, offsets, km: +km.toFixed(1), ...extra };
}

const via1 = [S.yug, S.sarafovo, S.pomorie, S.aheloy, S.ravda, S.nesOld, S.sb];
const via2 = [S.yug, S.kableshkovo, S.aheloy, S.nesNew, S.sb];
const sb = { network: "Автогара Юг, сектор 3", operator: "М-БУС, Ди Ес Бус", source: SRC_SB };
const po = { network: "Автогара Юг, сектор 4", operator: "Бургасбус, Конкорд-7", source: SRC_PO };

const lines = [
  await line("OFF-SB1", "Бургас – Поморие – Несебър – Слънчев бряг", via1, { ...sb, dir: "from", tt: "sb1" }),
  await line("OFF-SB1R", "Слънчев бряг – Несебър – Поморие – Бургас", [...via1].reverse(), { ...sb, dir: "back", tt: "sb1" }),
  await line("OFF-SB2", "Бургас – Каблешково – Несебър – Слънчев бряг", via2, { ...sb, dir: "from", tt: "sb2" }),
  await line("OFF-SB2R", "Слънчев бряг – Несебър – Каблешково – Бургас", [...via2].reverse(), { ...sb, dir: "back", tt: "sb2" }),
  await line("OFF-PO", "Бургас – Поморие", [S.yug, S.pomorie], { ...po, dir: "from", tt: "po" }),
  await line("OFF-POR", "Поморие – Бургас", [S.pomorie, S.yug], { ...po, dir: "back", tt: "po" })
];

// часове от официалните разписания. Слънчев бряг: публикувани са само тръгванията от Бургас
// („ежедневно“; 20:20 само в делник); за обратната посока часове няма и линията се показва без разписание.
const daily = (from, weekdayOnly = "") => ({ weekday: { from: `${from} ${weekdayOnly}`.trim() }, weekend: { from } });
const timetables = {
  sb1: {
    "М-БУС": daily("06:10 06:50 08:50 09:30 11:30 12:10 14:10 14:50 16:50 17:30 19:30", "20:20"),
    "Ди Ес Бус": daily("07:30 08:10 10:10 10:50 12:50 13:30 15:30 16:10 18:10 18:50 20:50 22:05")
  },
  sb2: {
    "М-БУС": daily("06:20 07:10 09:10 09:50 11:50 12:30 14:30 15:10 17:10 17:50 19:50"),
    "Ди Ес Бус": daily("07:50 08:30 10:30 11:10 13:10 13:50 15:50 16:30 18:30 19:10 21:20")
  },
  po: {
    "Бургасбус": {
      weekday: { from: "06:30 08:00 08:30 10:00 10:30 12:30 13:00 14:30 15:00 17:30 19:30", back: "07:00 07:30 09:00 09:30 11:30 12:00 13:30 14:00 16:30 18:30 20:30" },
      weekend: { from: "06:30 08:30 10:30 13:00 15:00 17:30 19:30", back: "07:30 09:30 12:00 14:00 16:30 18:30 20:30" }
    },
    "Конкорд-7": {
      weekday: { from: "07:30 09:00 09:30 11:30 12:00 13:30 14:00 15:30 16:30 18:30 20:30", back: "06:30 08:00 08:30 10:30 11:00 12:30 13:00 14:30 15:30 17:30 19:30" },
      weekend: { from: "07:30 09:30 12:00 14:00 16:30 18:30 20:30", back: "06:30 08:30 11:00 13:00 15:30 17:30 19:30" }
    }
  }
};
const out = { source: SRC_SB, name: "Бургас – Поморие – Несебър – Слънчев бряг", note: "Официални разписания на Бургасбус ЕООД (burgasbus.info); трасе по пътя; спирки от OpenStreetMap.", star: { extra: 0, label: "" }, lines, timetables };
fs.mkdirSync(new URL("../data-official/", import.meta.url), { recursive: true });
fs.writeFileSync(new URL("../data-official/burgas-north.json", import.meta.url), JSON.stringify(out));
for (const l of lines) console.log(`${l.name}: ${l.stops.map(s => s.n).join(" → ")}; ${l.offsets.at(-1)} мин, ${l.km} км`);
