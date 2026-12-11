// Симулация на няколко телефона, които се качват в един и същи автобус и изпращат точки
// към работещия сайт (локален или публикуван). Проверява дали алгоритъмът ги събира в една група.
//
//   node tools/simulate-phones.js https://where-is-the-bus-main.vercel.app [линия] [брой телефони] [секунди] [auto]
//
// Без номер на линия се взема автобус 94 в София. С „auto“ телефоните НЕ казват линията
// и алгоритъмът трябва сам да я познае по пътя.
import fs from "node:fs";

const [base = "http://localhost:3000", lineArg, nArg = "4", secArg = "240", modeArg] = process.argv.slice(2);
const routes = JSON.parse(fs.readFileSync(new URL("../public/data/routes.json", import.meta.url)));
const route = lineArg ? routes.find(r => r.id === lineArg) : routes.find(r => r.ref === "94" && /София/.test(r.network || ""));
const N = +nArg, SECONDS = +secArg, AUTO = modeArg === "auto";
const KX = 111320 * Math.cos(42.7 * Math.PI / 180), KY = 110540;
const P = route.geom.map(([lon, lat]) => [lon * KX, lat * KY]);
const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
// спирките по трасето (само напред)
let from = 0;
const stopAlong = route.stops.map(s => {
  const p = [s.lon * KX, s.lat * KY]; let best = null;
  for (let i = 1; i < P.length; i++) {
    if (cum[i] < from) continue;
    const a = P[i - 1], b = P[i], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
    let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0; t = Math.max(L ? Math.max(0, (from - cum[i - 1]) / L) : 0, Math.min(1, t));
    const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    if (!best || d < best[0]) best = [d, cum[i - 1] + t * L];
    if (best[0] < 30 && cum[i] > best[1] + 300) break;
  }
  return (from = best[1]);
});
const at = d => { let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; const t = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return [(P[i - 1][0] + t * (P[i][0] - P[i - 1][0])) / KX, (P[i - 1][1] + t * (P[i][1] - P[i - 1][1])) / KY]; };
// автобусът: 9 м/с, 25 секунди на всяка спирка, тръгва от 3-тата спирка
function busAlong(t) {
  let along = stopAlong[2], time = 0;
  for (let k = 3; k < stopAlong.length; k++) {
    const need = (stopAlong[k] - along) / 9;
    if (time + need >= t) return along + (t - time) * 9;
    time += need; along = stopAlong[k];
    if (time + 25 >= t) return along;
    time += 25;
  }
  return along;
}
const UA = "Mozilla/5.0 (KadeEReysat test; simulate-phones)";
const phones = Array.from({ length: N }, (_, i) => ({ id: `sim${Date.now().toString(36)}${i}`, off: i * 2.5, last: null }));
console.log(`Линия: ${route.name} (${route.id}), ${N} телефона, ${SECONDS} с, ${AUTO ? "линията НЕ се казва (автоматично)" : "линията е избрана"}`);
const t0 = Date.now();
for (let s = 0; s <= SECONDS; s += 5) {
  await new Promise(r => setTimeout(r, Math.max(0, t0 + s * 1000 - Date.now())));
  const res = await Promise.all(phones.map(async ph => {
    const [lon, lat] = at(busAlong(s) + ph.off);
    const body = { device: ph.id, lat: lat + (Math.random() - 0.5) * 0.0001, lon: lon + (Math.random() - 0.5) * 0.00012, acc: 8, line: AUTO ? undefined : route.id };
    try { const r = await fetch(`${base}/api/ping`, { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": UA }, body: JSON.stringify(body) }); return ph.last = await r.json(); }
    catch (e) { return { error: e.message }; }
  }));
  const groups = [...new Set(res.map(r => r.group))];
  console.log(`${String(s).padStart(3)} с | линия: ${[...new Set(res.map(r => r.line))].join(",")} | групи: ${groups.join(",")} | вид: ${[...new Set(res.map(r => r.kind))].join(",")} | телефони: ${res.map(r => r.phones).join("/")} | увереност: ${res.map(r => r.confidence ?? "-").join("/")}${res.some(r => r.next) ? ` | следваща: ${res.find(r => r.next).next.name} ${res.find(r => r.next).next.mins} мин` : ""}`);
}
const fin = phones.map(p => p.last);
const ok = fin.every(r => r && r.group && r.group === fin[0].group) && fin[0].phones >= Math.min(N, 3) && fin[0].kind === "bus";
console.log(ok ? `\nУСПЕХ: всички ${N} телефона са в група #${fin[0].group}, разпозната като автобус.` : "\nНЕУСПЕХ: телефоните не са събрани в една потвърдена група.");
process.exit(ok ? 0 : 1);
