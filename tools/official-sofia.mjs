// Междуградски линии от и до Централна автогара София.
// Източник: публичните разписания на centralnaavtogara.bg („Заминаващи“ и „Пристигащи“ за цял ден),
// с часовете по спирки, дните от седмицата и превозвача. Спирки извън България се пропускат.
// Пуска се: node tools/official-sofia.mjs → data-official/sofia-cag.json
import fs from "node:fs";
import { geocode, buildLine, saveCache, toMin } from "./lib-official.mjs";

const BASE = "https://www.centralnaavtogara.bg";
const CACHE = new URL("./.cache/", import.meta.url);
fs.mkdirSync(CACHE, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function page(url, file) {
  const f = new URL(file, CACHE);
  if (fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < 7 * 864e5) return fs.readFileSync(f, "utf8");
  const r = await fetch(url, { headers: { "User-Agent": "KadeEReysat/1.0 (school project)" } });
  const s = await r.text(); fs.writeFileSync(f, s); await sleep(2000); return s;
}
const un = s => s.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();

// дати: следващите сряда, петък, събота, неделя (за да хванем всички дни от седмицата)
const dates = [];
for (let d = new Date(); dates.length < 4; d = new Date(d.getTime() + 864e5)) if ([3, 5, 6, 0].includes(d.getDay()) && !dates.some(x => x.getDay() === d.getDay())) dates.push(new Date(d));
const fmt = d => `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;

const cards = new Map();
for (const d of dates) for (const kind of ["dep", "arr"]) {
  const url = kind === "dep" ? `${BASE}/avtobusi/sofia?date=${fmt(d)}&showAllDay=1` : `${BASE}/avtobusi?date=${fmt(d)}&showAllDay=1`;
  const s = await page(url, `${kind}_${fmt(d)}.html`);
  for (const c of s.split(/<article class="(?:departing|arriving)-bus-card">/).slice(1).map(x => x.split("</article>")[0])) {
    const dep = c.match(/Тръгва<\/span>\s*(\d{1,2}:\d\d)/)?.[1], arr = c.match(/Пристига<\/span>\s*(\d{1,2}:\d\d)/)?.[1];
    const name = un(c.match(/class="bus-direction">([\s\S]*?)<\/div>/)?.[1] || "");
    const ul = c.match(/<ul class="bus-stops">([\s\S]*?)<\/ul>/)?.[1] || "";
    const stops = [...ul.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(m => { const t = un(m[1]); const mm = t.match(/^(.*?)\s*\((.*)\)\s*$/); const n = mm ? mm[1] : t; const tm = (mm ? mm[2] : "").match(/\b(\d{1,2}:\d\d)\b/); const pr = (mm ? mm[2] : "").match(/Цена\s*([\d.,]+)\s*€/); return [n.trim(), tm ? tm[1] : null, pr ? +pr[1].replace(",", ".") : null]; });
    const days = [...c.matchAll(/<span class="([^"]*)" title="(?:понеделник|вторник|сряда|четвъртък|петък|събота|неделя)"/g)].map(m => m[1].includes("travels") ? "1" : "0").join("");
    const carrier = un(c.match(/class="bus-carrier">([\s\S]*?)<\/div>/)?.[1] || "");
    const id = c.match(/\/schedule\/(\d+)/)?.[1] || name;
    if (!dep || days.length !== 7) continue;
    cards.set(`${kind}|${id}|${dep}`, { kind, name, dep, arr, stops, days, carrier });
  }
}

const isSofia = n => /^софия/i.test(n.trim());
const lines = new Map(); // ключ: спирки + превозвач
for (const c of cards.values()) {
  let st = c.stops.slice();
  if (c.kind === "dep" && !isSofia(st[0]?.[0] || "")) st.unshift(["София", c.dep]);
  if (c.kind === "dep" && st[0][1] == null) st[0][1] = c.dep;
  if (c.kind === "arr") { if (!isSofia(st.at(-1)[0])) st.push(["София", c.arr]); else st[st.length - 1] = ["София", c.arr]; if (st[0][1] == null) st[0][1] = c.dep; }
  if (c.kind === "dep" && st.at(-1)[1] == null) st[st.length - 1][1] = c.arr;
  // минути от началото (през полунощ)
  let prev = null, add = 0;
  // през полунощ: голям скок назад = следващ ден; малък скок назад = грешен час, пропуска се
  const mins = st.map(([, t]) => { if (t == null) return null; let m = toMin(t) + add; if (prev != null && m < prev) { if (prev - m > 360) { add += 1440; m += 1440; } else return null; } prev = m; return m; });
  const pts = geocode(st.map(x => x[0]));
  const keep = pts.map((p, i) => p ? i : -1).filter(i => i >= 0);
  if (keep.length < 2) continue;
  // ако първата спирка е в чужбина, курсът „тръгва“ от първата българска
  const base = mins[keep[0]];
  if (base == null) continue;
  const stops = keep.map(i => ({ ...pts[i], snap: !/автогара/i.test(pts[i].n) }));
  const times = keep.map(i => mins[i] == null ? null : mins[i] - base);
  const t0 = mins[keep[0]] % 1440, t = `${String(Math.floor(t0 / 60)).padStart(2, "0")}:${String(t0 % 60).padStart(2, "0")}`;
  const key = stops.map(s => s.n).join(">") + "|" + c.carrier;
  if (!lines.has(key)) lines.set(key, { name: stops[0].n.split(",")[0] + " – " + stops.at(-1).n.split(",")[0], operator: c.carrier, stops, trips: [] });
  const L = lines.get(key);
  // цена от началната спирка (София) до всяка спирка, ако е дадена
  if (c.kind === "dep") { L.pr = L.pr || keep.map(() => []); keep.forEach((i, j) => { if (st[i][2] != null) L.pr[j].push(st[i][2]); }); }
  if (!L.trips.some(x => x.t === t)) L.trips.push({ t, d: c.days, times });
  else { const x = L.trips.find(x => x.t === t); x.d = [...x.d].map((v, i) => v === "1" || c.days[i] === "1" ? "1" : "0").join(""); }
}

const out = [];
let k = 0;
for (const L of lines.values()) {
  k++;
  const l = await buildLine({ id: `OFF-SF${k}`, name: L.name, operator: L.operator.replace(/\s+(ООД|ЕООД|АД|ЕТ|ДЗЗД)$/i, ""), network: "Централна автогара София", source: BASE, stops: L.stops, trips: L.trips, prices: L.pr ? L.pr.map(a => a.length ? a.sort((x, y) => x - y)[a.length >> 1] : null) : null });
  if (l) out.push(l);
  if (k % 20 === 0) { saveCache(); console.log(`${k}/${lines.size}`); }
}
saveCache();
fs.writeFileSync(new URL("../data-official/sofia-cag.json", import.meta.url), JSON.stringify({ v: 2, source: BASE, name: "Централна автогара София", note: "Разписания от сайта на Централна автогара София (centralnaavtogara.bg); трасе по пътя.", lines: out }));
console.log(`${cards.size} курса → ${out.length} линии; ${out.reduce((a, l) => a + l.trips.length, 0)} курса в данните`);
