// Функции за пътниците от провинцията: карта за общините, точност на линиите, сигнали, предложени разписания,
// снимки и описание на спирки, „Изчакай ме“. Всичко е анонимно; в големите градове (src/regions.js) част от тях е изключена.
// Данните се пазят в Upstash Redis, ако го има, иначе в паметта на сървъра.
import { kv, hasKV } from "./kv.js";
import { outsideBig, distM } from "../src/regions.js";

const mem = new Map();
async function load(key, def) {
  if (hasKV) { try { const v = await kv.get(key); if (v != null) return v; } catch { /* паметта */ } }
  const m = mem.get(key);
  return m && (!m.exp || m.exp > Date.now()) ? structuredClone(m.v) : def;
}
async function save(key, v, ttl) {
  mem.set(key, { v: structuredClone(v), exp: ttl ? Date.now() + ttl * 1000 : 0 });
  if (hasKV) { try { await kv.set(key, v, ttl); } catch { /* паметта */ } }
}
const okPt = p => p && Number.isFinite(+p.lat) && Number.isFinite(+p.lon) && Math.abs(+p.lat) <= 90 && Math.abs(+p.lon) <= 180;
const pt = p => ({ lat: +(+p.lat).toFixed(5), lon: +(+p.lon).toFixed(5) });
const stopKey = p => `${Math.round(p.lat * 1000)},${Math.round(p.lon * 1000)}`; // клетка ~100 м
const near3 = p => { const a = Math.round(p.lat * 1000), b = Math.round(p.lon * 1000), out = []; for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) out.push(`${a + i},${b + j}`); return out; };
const txt = (s, n) => String(s ?? "").replace(/[<>]/g, "").trim().slice(0, n);
const HOUR = 3600e3;

export function createExtras({ settlements = [] } = {}) {
  const rate = new Map(); // ключ → време на последното действие
  const limited = (key, ms) => { const now = Date.now(), t = rate.get(key); if (t && now - t < ms) return true; rate.set(key, now); if (rate.size > 20000) rate.clear(); return false; };
  const placeName = p => { let b = null; for (const x of settlements) { const d = Math.hypot((x.lat - p.lat) * 111, (x.lon - p.lon) * 82); if (!b || d < b.d) b = { x, d }; } return b ? `${b.x.t} ${b.x.n}` : ""; };

  // ---------- 1. карта за общините: къде се търси път, а линия няма ----------
  async function logDemand(from, to, opts, ip) {
    if (!outsideBig(from) && !outsideBig(to)) return;
    const best = opts[0];
    const transit = best && best.legs.some(l => l.type === "ride" || l.type === "train");
    const why = !transit ? "none" : best.gapKm > 0 ? "gap" : best.firstDep != null && best.start != null && best.firstDep - best.start > 7200 ? "wait" : !best.scheduled ? "nosched" : null;
    if (!why) return;
    const cells = [from, to].filter(outsideBig).map(p => ({ lat: Math.round(p.lat * 50) / 50, lon: Math.round(p.lon * 50) / 50 })); // клетка ~2 км
    if (limited(`d|${ip}|${cells.map(c => `${c.lat},${c.lon}`).join("|")}`, 10 * 60e3)) return; // едно и също търсене се брои веднъж на 10 мин
    const d = await load("kr:demand", { cells: {}, since: new Date().toISOString() });
    for (const c of cells) {
      const k = `${c.lat},${c.lon}`;
      const x = d.cells[k] || (d.cells[k] = { lat: c.lat, lon: c.lon, place: placeName(c), n: 0, none: 0, gap: 0, wait: 0, nosched: 0 });
      x.n++; x[why]++;
    }
    const keys = Object.keys(d.cells);
    if (keys.length > 4000) keys.sort((a, b) => d.cells[a].n - d.cells[b].n).slice(0, keys.length - 4000).forEach(k => delete d.cells[k]);
    await save("kr:demand", d);
  }

  // ---------- 2. точност на линиите (само от истински телефони и сигнали) ----------
  async function recordDelay(route, delayMin) {
    const r = await load("kr:rel", {});
    const x = r[route] || (r[route] = { n: 0, ok: 0, late: 0, missed: 0, sum: 0 });
    x.n++; x.sum += delayMin; if (delayMin <= 5 && delayMin >= -3) x.ok++; else if (delayMin > 5) x.late++;
    await save("kr:rel", r);
  }
  async function reliability(ids) {
    const r = await load("kr:rel", {}), out = {};
    for (const id of ids) { const x = r[id]; if (x) out[id] = { n: x.n + x.missed, ok: x.ok, pct: x.n + x.missed ? Math.round(100 * x.ok / (x.n + x.missed)) : null, avgLate: x.n ? Math.round(x.sum / x.n) : null }; }
    return out;
  }

  // ---------- 3. сигнали от пътниците (само извън големите градове) ----------
  const TYPES = ["notcame", "full", "nostop"];
  async function reports(ids) {
    const out = {};
    for (const id of ids) {
      const list = (await load(`kr:rep:${id}`, [])).filter(x => Date.now() - x.t < 3 * HOUR);
      if (list.length) out[id] = list.map(x => ({ type: x.type, stop: x.stop, ago: Math.round((Date.now() - x.t) / 60e3) })).reverse();
    }
    return out;
  }

  // ---------- 11. „Изчакай ме“ ----------
  async function waiting(route) { return (await load(`kr:wait:${route}`, [])).filter(x => Date.now() - x.t < 5 * 60e3).map(x => ({ stop: x.stop, idx: x.idx, ago: Math.round((Date.now() - x.t) / 60e3) })); }

  // анотира вариантите: точност и сигнали за всяка линия
  async function annotate(options) {
    const ids = [...new Set(options.flatMap(o => o.legs.filter(l => l.type === "ride").map(l => l.route)))];
    if (!ids.length) return;
    const [rel, rep] = await Promise.all([reliability(ids), reports(ids)]);
    for (const o of options) for (const l of o.legs) if (l.type === "ride") {
      l.rel = rel[l.route] || { n: 0 };
      l.outside = outsideBig(l.board);
      if (l.outside && rep[l.route]) l.reports = rep[l.route];
    }
  }

  async function handle(p, url, req, res, { json, body, ip, who }) {
    // 1
    if (p === "/api/demand") {
      const d = await load("kr:demand", { cells: {} });
      const list = Object.values(d.cells).sort((a, b) => b.n - a.n).slice(0, 500);
      return json(res, { since: d.since || null, total: list.reduce((a, x) => a + x.n, 0), cells: list });
    }
    // 2 и 3
    if (p === "/api/reports" && req.method === "GET") {
      const ids = (url.searchParams.get("routes") || "").split(",").filter(Boolean).slice(0, 10);
      const [rep, rel] = await Promise.all([reports(ids), reliability(ids)]);
      return json(res, { reports: rep, reliability: rel });
    }
    if (p === "/api/report" && req.method === "POST") {
      const b = await body(req);
      if (!TYPES.includes(b.type) || !b.route || !okPt(b.stop)) return json(res, { error: "Невалиден сигнал." }, 400);
      if (!outsideBig(b.stop)) return json(res, { error: "Сигналите са за линиите извън големите градове." }, 400);
      if (limited(`ri|${ip}`, 15e3) || limited(`r|${b.device || ip}|${b.route}|${b.type}`, 10 * 60e3)) return json(res, { error: "Вече изпратихте този сигнал. Опитайте след малко." }, 429);
      const key = `kr:rep:${txt(b.route, 40)}`;
      const list = (await load(key, [])).filter(x => Date.now() - x.t < 3 * HOUR);
      list.push({ type: b.type, stop: txt(b.stop.name, 60), t: Date.now() });
      await save(key, list.slice(-30), 3 * 3600);
      if (b.type === "notcame") { const r = await load("kr:rel", {}); const x = r[b.route] || (r[b.route] = { n: 0, ok: 0, late: 0, missed: 0, sum: 0 }); x.missed++; await save("kr:rel", r); }
      return json(res, { ok: true });
    }
    // 6. предложено разписание (само извън големите градове, само с профил)
    if (p === "/api/suggest" && req.method === "GET") {
      const q = { lat: +url.searchParams.get("lat"), lon: +url.searchParams.get("lon") };
      if (!okPt(q)) return json(res, []);
      const all = (await Promise.all(near3(q).map(k => load(`kr:sug:${k}`, [])))).flat().filter(s => distM(s.stop, q) < 150);
      return json(res, all.map(s => ({ id: s.id, line: s.line, to: s.to, times: s.times, days: s.days, note: s.note, confirms: s.confirms.length, t: s.t })));
    }
    if (p === "/api/suggest" && req.method === "POST") {
      const w = who(); if (!w) return json(res, { error: "Влезте в профила си, за да предложите разписание." }, 401);
      const b = await body(req);
      if (b.confirm) {
        const k = String(b.key || ""), list = await load(`kr:sug:${k}`, []), s = list.find(x => x.id === b.confirm);
        if (!s) return json(res, { error: "Няма такова предложение." }, 404);
        if (s.by !== w.name && !s.confirms.includes(w.name)) s.confirms.push(w.name);
        await save(`kr:sug:${k}`, list); return json(res, { ok: true, confirms: s.confirms.length });
      }
      if (!okPt(b.stop) || !outsideBig(b.stop)) return json(res, { error: "Предложения се приемат за спирки извън София, Пловдив и Бургас." }, 400);
      const times = String(b.times || "").match(/\b([01]?\d|2[0-3])[:.][0-5]\d\b/g);
      if (!times || !times.length) return json(res, { error: "Напишете поне един час, например 07:15." }, 400);
      if (limited(`s|${w.name}`, 30e3)) return json(res, { error: "Изчакайте малко преди следващото предложение." }, 429);
      const stop = { name: txt(b.stop.name, 60), ...pt(b.stop) }, k = stopKey(stop);
      const list = await load(`kr:sug:${k}`, []);
      const item = { id: Math.random().toString(36).slice(2, 10), stop, line: txt(b.line, 40), to: txt(b.to, 60), times: [...new Set(times.map(x => x.replace(".", ":").padStart(5, "0")))].sort(), days: /^[01]{7}$/.test(b.days) ? b.days : "1111111", note: txt(b.note, 200), by: w.name, confirms: [], t: Date.now() };
      list.push(item); await save(`kr:sug:${k}`, list.slice(-40));
      return json(res, { ok: true, id: item.id, key: k });
    }
    // 9. снимки и описание на спирката
    if (p === "/api/stopinfo" && req.method === "GET") {
      const q = { lat: +url.searchParams.get("lat"), lon: +url.searchParams.get("lon") };
      if (!okPt(q)) return json(res, null);
      const all = (await Promise.all(near3(q).map(k => load(`kr:si:${k}`, null)))).filter(x => x && distM(x.stop, q) < 120);
      if (!all.length) return json(res, null);
      const f = { shelter: 0, bench: 0, ramp: 0, light: 0, votes: 0 }, notes = [], photos = [];
      for (const x of all) { for (const k in f) f[k] += x.f[k] || 0; notes.push(...x.notes); photos.push(...x.photos); }
      return json(res, { flags: f, notes: notes.sort((a, b) => b.t - a.t).slice(0, 5), photos: photos.sort((a, b) => b.t - a.t).slice(0, 3) });
    }
    if (p === "/api/stopinfo" && req.method === "POST") {
      const b = await body(req);
      if (!okPt(b.stop)) return json(res, { error: "Липсва спирка." }, 400);
      if (limited(`si|${ip}|${stopKey(b.stop)}`, 60e3)) return json(res, { error: "Изчакайте минута преди нова промяна за тази спирка." }, 429);
      const photo = typeof b.photo === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.photo) && b.photo.length < 400e3 ? b.photo : null;
      if (b.photo && !photo) return json(res, { error: "Снимката трябва да е JPEG до 300 KB." }, 400);
      const k = `kr:si:${stopKey(b.stop)}`;
      const x = await load(k, { stop: { name: txt(b.stop.name, 60), ...pt(b.stop) }, f: { shelter: 0, bench: 0, ramp: 0, light: 0, votes: 0 }, notes: [], photos: [] });
      const fl = b.flags || {};
      if (Object.keys(fl).length) { x.f.votes++; for (const key of ["shelter", "bench", "ramp", "light"]) if (fl[key]) x.f[key]++; }
      if (b.text) x.notes = [...x.notes, { text: txt(b.text, 200), t: Date.now() }].slice(-10);
      if (photo) x.photos = [...x.photos, { data: photo, t: Date.now() }].slice(-3);
      await save(k, x);
      return json(res, { ok: true });
    }
    // 11. „Изчакай ме“: само до 1 минута пеша от спирката и извън големите градове
    if (p === "/api/waitme" && req.method === "GET") return json(res, await waiting(String(url.searchParams.get("route") || "")));
    if (p === "/api/waitme" && req.method === "POST") {
      const b = await body(req);
      if (!b.route || !okPt(b.stop) || !okPt(b.pos)) return json(res, { error: "Липсват данни." }, 400);
      if (!outsideBig(b.stop)) return json(res, { error: "„Изчакай ме“ е само извън големите градове." }, 400);
      if (distM(b.stop, b.pos) - Math.min(40, +b.acc || 0) > 90) return json(res, { error: "Трябва да сте на по-малко от минута пеша от спирката." }, 400);
      if (limited(`w|${b.device || ip}|${b.route}`, 3 * 60e3)) return json(res, { error: "Вече помолихте автобуса да изчака." }, 429);
      const key = `kr:wait:${txt(b.route, 40)}`;
      const list = (await load(key, [])).filter(x => Date.now() - x.t < 5 * 60e3);
      list.push({ stop: txt(b.stop.name, 60), idx: +b.idx || 0, t: Date.now() });
      await save(key, list.slice(-10), 300);
      return json(res, { ok: true });
    }
    return null;
  }
  return { handle, logDemand, recordDelay, annotate };
}
