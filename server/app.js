// Сървърът: търсене на маршрут „от къде до къде“, точки от телефони, алгоритъмът и данни на живо.
// Изпраща към браузъра САМО линиите, които потребителят е избрал. Така нищо не се натоварва.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prepareRoute, clock, toXY } from "./geo.js";
import { Tracker } from "./tracker.js";
import { Simulator } from "./simulator.js";
import { Router } from "./router.js";
import { Users } from "./users.js";
import { FeedStore, officialFeed } from "./gtfs.js";
import { createExtras } from "./extras.js";
import { walkPaths } from "./walk.js";
import os from "node:os";
import { kv, hasKV } from "./kv.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "public", "data");

const sofiaNow = () => {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const g = k => +p.find(x => x.type === k).value;
  return g("hour") * 3600 + g("minute") * 60 + g("second");
};

// днешната дата в София (дни от 1970)
const sofiaDay = () => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [y, m, d] = p.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 864e5;
};
const hm = sec => { sec = ((sec % 86400) + 86400) % 86400; return `${String(Math.floor(sec / 3600)).padStart(2, "0")}:${String(Math.floor(sec / 60) % 60).padStart(2, "0")}`; };

// serverless = true на Vercel: файловете са само за четене, разписанията идват готови от сглобяването
export function createApp({ autoStart = true, serverless = false } = {}) {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA, "routes.json"), "utf8"));
  // междуградски линии с официално разписание от общината, които ги няма в OpenStreetMap (data-official/)
  const OFFICIAL = path.join(ROOT, "data-official"), officialData = [];
  try { for (const f of fs.readdirSync(OFFICIAL)) if (f.endsWith(".json")) { const d = JSON.parse(fs.readFileSync(path.join(OFFICIAL, f), "utf8")); officialData.push([f, d]); raw.push(...d.lines); } } catch { /* няма */ }
  for (const r of raw) if (r.id.startsWith("P")) r.kind = "извънградска";
  const routes = raw.filter(r => r.geom.length > 1 && r.stops.length > 1).map(prepareRoute);
  const byId = new Map(routes.map(r => [r.id, r]));
  const router = new Router(routes, JSON.parse(fs.readFileSync(path.join(DATA, "rail.json"), "utf8")));
  const users = new Users(serverless ? path.join(os.tmpdir(), "data-users.json") : path.join(ROOT, "data-users.json"));
  // истински разписания от Националната точка за достъп (БДЖ и градовете); обновяват се сами
  const feeds = new FeedStore(path.join(ROOT, "data-gtfs"));
  for (const [f, d] of officialData) feeds.feeds.set(`official-${f}`, officialFeed(d, `official-${f}`));
  if (autoStart && !serverless) feeds.auto();
  const isCity = k => /градска|трамвай|тролейбус|метро/.test(k || "");

  // към всеки вариант: истинските часове на влаковете и автобусите (където има разписание), закъснения на влаковете
  async function addSchedules(options, start = null, access = false, school = false) {
    const now = start ? start.sec : sofiaNow(), day = start ? start.day : sofiaDay();
    const isNow = !start;
    const tf = feeds.trains;
    const rt = tf && isNow ? await feeds.realtime(tf.id, "trip_updates") : null;
    for (const o of options) {
      let t = now, all = true, any = false;
      const firstTransit = o.legs.find(l => l.type === "ride" || l.type === "train");
      const firstIdx = o.legs.indexOf(firstTransit);
      for (const l of o.legs) {
        if (l.type === "walk" || l.type === "gap") { t += l.mins * 60; continue; }
        if (l.type === "train") {
          const c = tf && tf.connect({ name: l.board.name, lat: l.board.lat, lon: l.board.lon }, { name: l.alight.name, lat: l.alight.lat, lon: l.alight.lon }, day, t);
          if (!c) { all = false; l.timetable = null; t += (l.mins + 20) * 60; continue; }
          const trains = c.legs.map(x => {
            const u = rt?.updates.get(x.trip);
            return { train: x.train, type: x.type, number: x.number, trip: x.trip, feed: tf.id, from: x.from, to: x.to, dep: hm(x.dep), arr: hm(x.arr), stops: x.stops, delayMin: u && u.delay != null ? Math.max(0, Math.round(u.delay / 60)) : null };
          });
          const lateEnd = trains[trains.length - 1].delayMin || 0;
          l.timetable = { dep: hm(c.dep), arr: hm(c.arr + lateEnd * 60), waitMin: Math.round((c.dep - t) / 60), trains, live: !!rt };
          if (o.firstDep == null && firstTransit === l) o.firstDep = c.dep;
          l.ref = trains.map(x => x.train).join(" + ");
          l.mins = Math.round((c.arr - c.dep) / 60) + lateEnd;
          t = c.arr + lateEnd * 60; any = true;
          continue;
        }
        // автобус, трамвай, тролейбус, метро
        let deps = [];
        // официална линия: най-ранният курс на която и да е официална линия между същите две спирки
        // (един превозвач кара през селата, друг е експрес, но пътникът хваща първия)
        const off = String(l.route).startsWith("OFF-"), here = feeds.forPoint(l.board);
        const tries = off ? [...here.filter(f => f.lines?.size).map(f => [f, null]), ...here.map(f => [f, l.route])] : here.map(f => [f, l.route]);
        for (const [f, lid] of tries) { deps = f.nextDirect({ name: l.board.name, lat: l.board.lat, lon: l.board.lon }, { name: l.alight.name, lat: l.alight.lat, lon: l.alight.lon }, day, t, l.ref, 3, access, lid, school); if (deps.length) {
          // колко курса остават днес (за „последен курс“)
          const left = deps[0].dep < 86400 ? f.nextDirect({ name: l.board.name, lat: l.board.lat, lon: l.board.lon }, { name: l.alight.name, lat: l.alight.lat, lon: l.alight.lon }, day, deps[0].dep, l.ref, 60, access, lid, school, 86400 - deps[0].dep - 1).length : 0;
          l.schedule = { source: f.name, feed: f.id, access: access ? (f.hasAccess ? "yes" : "unknown") : null, left, deps: deps.map(d => ({ dep: hm(d.dep), arr: hm(d.arr), next: d.dep >= 86400 ? 1 : 0, school: d.school, head: d.head, trip: d.trip })), waitMin: Math.round((deps[0].dep - t) / 60) }; break; } }
        if (deps.length) { l.mins = Math.round((deps[0].arr - deps[0].dep) / 60); t = deps[0].arr; any = true; if (o.firstDep == null && firstTransit === l) o.firstDep = deps[0].dep; }
        else {
          all = false; t += (l.mins + (isCity(l.kind) ? 5 : 15)) * 60;
          // линия с официално разписание, но без курс в следващите часове: тя не върви сега
          if (String(l.route).startsWith("OFF-") && [...feeds.feeds.values()].some(f => f.lines?.has(l.route))) o.noService = true;
        }
      }
      if (!any) t = now + o.mins * 60;
      o.mins = Math.round((t - now) / 60); o.arrive = hm(t); o.depart = hm(now); o.scheduled = all; o.start = now; o.end = t;
      // тръгване от дома: колкото по-късно може, без да се изпусне първият курс
      const firstWalk = o.legs.slice(0, Math.max(0, firstIdx)).reduce((a, l) => a + l.mins * 60, 0);
      if (o.firstDep != null) { o.leave = hm(o.firstDep - firstWalk - 60); o.mins = Math.round((t - (o.firstDep - firstWalk - 60)) / 60); o.leaveNext = o.firstDep - firstWalk - 60 >= 86400 ? 1 : 0; }
      o.arriveNext = t >= 86400 ? 1 : 0; // пристигане на следващия ден (за надпис „утре“)
    }
    // подредба по време, но участъците „без обществен транспорт“ (такси) се наказват: 4 мин на км,
    // за да не изпреварват истинската линия само защото с такси е по-бързо
    // Ако има вариант изцяло с обществен транспорт, смесените „автобус + такси“ не се показват,
    // а вариантът само с кола/такси остава последен като алтернатива.
    if (options.some(o => !o.noService)) options = options.filter(o => !o.noService);
    const transit = o => o.legs.some(l => l.type === "ride" || l.type === "train");
    const key = o => o.mins + (o.gapKm || 0) * 4;
    const pure = options.filter(o => transit(o) && !o.gapKm), mixed = options.filter(o => transit(o) && o.gapKm), car = options.filter(o => !transit(o));
    // без „обиколки“: вариант, който се прекачва в точка по-далеч от целта от самото начало
    // (напр. Несебър → Слънчев бряг → обратно към Бургас), не се показва, ако има друг
    const pt = l => l.type === "walk" || l.type === "gap" ? l.to : l.alight;
    const startOf = o => { const l = o.legs[0]; return l.type === "walk" || l.type === "gap" ? l.from : l.board; };
    const far = (a, b) => Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 82);
    const detour = o => { const A = startOf(o), B = pt(o.legs.at(-1)); if (!A || !B) return false; const d0 = far(A, B); return o.legs.slice(0, -1).some(l => (l.type === "ride" || l.type === "train") && pt(l) && far(pt(l), B) > d0 + 1); };
    const keep = list => { const ok = list.filter(o => !detour(o)); return ok.length ? ok : list; };
    // смесен вариант има смисъл само ако автобусът/влакът наистина спестява път с кола
    const carKm = car.length ? Math.min(...car.map(o => o.gapKm || 0)) : Infinity;
    const useful = mixed.filter(o => o.gapKm < carKm * 0.85);
    const main = keep(pure.length ? pure : useful.length ? useful : mixed);
    const best = Math.min(...main.map(key));
    let out = main.filter(o => key(o) <= best * 1.5 + 30).sort((a, b) => key(a) - key(b));
    // вариант с повече прекачвания има смисъл само ако не е много по-бавен от най-добрия
    const rides = o => o.legs.filter(l => l.type === "ride" || l.type === "train").length;
    if (out.length) { const top = out[0]; out = out.filter(o => o === top || !(rides(o) > rides(top) && o.mins > top.mins * 1.25 + 5)); }
    // еднакви варианти (същите часове и същия брой качвания) се показват веднъж
    const sig = new Set();
    out = out.filter(o => { const k = `${o.leave || o.depart}|${o.arrive}|${rides(o)}|${o.legs.filter(l => l.schedule).map(l => l.schedule.deps[0].trip).join(",")}`; if (sig.has(k)) return false; sig.add(k); return true; });
    return out.concat(car.sort((a, b) => a.mins - b.mins).slice(0, 1));
  }
  // истинските превозни средства от официалните данни в реално време (където ги има) за следващите курсове
  function official(sc) {
    if (!sc || !sc.feed) return null;
    const pos = feeds.hasRealtime(sc.feed, "vehicle_positions") ? feeds.realtimeNow(sc.feed, "vehicle_positions") : null;
    const upd = feeds.hasRealtime(sc.feed, "trip_updates") ? feeds.realtimeNow(sc.feed, "trip_updates") : null;
    if (!pos && !upd) return null;
    const out = [];
    for (const d of sc.deps) {
      const u = upd?.updates.get(d.trip), v = pos?.vehicles.find(x => x.trip === d.trip);
      const delay = u && u.delay != null ? Math.round(u.delay / 60) : null;
      if (delay == null && !v) continue;
      out.push({ dep: d.dep, delayMin: delay, eta: delay != null ? hm(d.at + delay * 60) : d.dep, at: d.at + (delay || 0) * 60, lat: v?.lat ?? null, lon: v?.lon ?? null, id: v?.id || d.trip });
    }
    return { list: out, positions: !!pos };
  }
  // разписание за спирката на пътника (за кутията „на живо“, когато няма автобус с телефони)
  const schedCache = new Map();
  function stopSchedule(id, idx) {
    const key = `${id}|${idx}`, c = schedCache.get(key);
    if (c && Date.now() - c.at < 60000) return c.data;
    const r = byId.get(id); if (!r) return null;
    const a = r.stops[idx], b = r.stops[Math.min(idx + 3, r.stops.length - 1)];
    let data = null;
    if (a && b && b !== a) for (const f of feeds.forPoint(a)) {
      const deps = f.nextDirect({ name: a.name, lat: a.lat, lon: a.lon }, { name: b.name, lat: b.lat, lon: b.lon }, sofiaDay(), sofiaNow(), r.ref, 3);
      if (deps.length) { data = { source: f.name, feed: f.id, deps: deps.map(d => ({ dep: hm(d.dep), at: d.dep, trip: d.trip })) }; break; }
    }
    schedCache.set(key, { at: Date.now(), data });
    return data;
  }

  // населени места за търсене (на сървъра, за да не се тегли голям файл в браузъра)
  const settlements = JSON.parse(fs.readFileSync(path.join(DATA, "settlements.json"), "utf8"));
  settlements.push({ n: "Слънчев бряг", t: "к.к.", k: "town", lat: 42.6913, lon: 27.7065, o: "Бургас", p: 5000 });
  const norm = x => x.toLowerCase().replace(/ё/g, "е").trim();
  for (const x of settlements) x.q = norm(x.n);
  const extras = createExtras({ settlements });

  // мрежа от спирки за бързо търсене по разстояние
  const CELL = 500;
  const grid = new Map();
  for (const r of routes) r.stops.forEach((s, i) => {
    const [x, y] = toXY(s.lon, s.lat);
    s.x = x; s.y = y;
    const k = `${Math.floor(x / CELL)}|${Math.floor(y / CELL)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ r, i });
  });
  const near = (x, y, rad) => {
    const out = [], n = Math.ceil(rad / CELL);
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const e of grid.get(`${cx + i}|${cy + j}`) || []) {
      const s = e.r.stops[e.i], d = Math.hypot(s.x - x, s.y - y);
      if (d <= rad) out.push({ ...e, d });
    }
    return out;
  };

  const tracker = new Tracker(routes);
  // точност на линиите: истински автобус (с истински телефони), спрял на спирка → закъснение спрямо разписанието
  tracker.onServe = (l, v, idx, t, real) => {
    if (!real || v.kind !== "bus" || idx >= l.stops.length - 1) return;
    const a = l.stops[idx], b = l.stops[Math.min(idx + 2, l.stops.length - 1)];
    for (const f of feeds.forPoint(a)) {
      const deps = f.nextDirect({ name: a.name, lat: a.lat, lon: a.lon }, { name: b.name, lat: b.lat, lon: b.lon }, sofiaDay(), t - 3600, l.ref, 8, false, l.id, true, 7200);
      if (!deps.length) continue;
      const near = deps.reduce((x, d) => Math.abs(d.dep - t) < Math.abs(x.dep - t) ? d : x);
      if (Math.abs(near.dep - t) <= 3600) extras.recordDelay(l.id, Math.round((t - near.dep) / 60)).catch(() => {});
      return;
    }
  };
  const sim = new Simulator(routes);
  sim.t = sofiaNow();
  const state = { speed: 1, nextUpdate: sim.t + 10 };

  function advance(seconds) {
    for (let k = 0; k < seconds; k++) {
      sim.step(1);
      for (const p of sim.pings()) tracker.ingest(p);
      if (sim.t >= state.nextUpdate) { tracker.update(sim.t); state.nextUpdate = sim.t + 10; }
    }
  }
  // нова линия в симулацията: превърта 10 минути, за да има вече открити автобуси
  // board: Map(линия -> индекс на спирката на пътника); времето никога не се връща назад за вече следена линия
  function watch(ids, board = new Map()) {
    for (const id of ids) {
      if (!sim.watch(id, 600)) {
        if (board.has(id) && !tracker.arrivals(id, board.get(id), sim.t).length) sim.spawnBefore(id, board.get(id));
        continue;
      }
      const T = sim.t;
      sim.t = T - 600;
      for (let k = 0; k < 600; k++) {
        if (k === 520 && board.has(id) && !tracker.arrivals(id, board.get(id), sim.t).length) sim.spawnBefore(id, board.get(id));
        sim.step(1, id);
        for (const p of sim.pings(id)) tracker.ingest(p);
        if (k % 10 === 9) tracker.update(sim.t, new Set([id]));
      }
      sim.t = T;
    }
  }

  function routePublic(r) {
    return { id: r.id, name: r.name, ref: r.ref, kind: r.kind, network: r.network, operator: r.operator, source: r.source, trace: r.trace, note: r.note,
      km: +(r.total / 1000).toFixed(1), geom: r.geom, stops: r.stops.map(s => ({ name: s.name, lat: s.lat, lon: s.lon })) };
  }

  // Ориентировъчно време, когато няма автобус на живо. Официални разписания няма,
  // затова се смята от обичайния интервал за вида линия (работно време 5:30-22:30).
  function estimate(id, idx, t) {
    const r = byId.get(id); if (!r) return null;
    const h = r.nominal.headway, start = 5.5 * 3600, end = 22.5 * 3600, off = r.stops[idx].offset;
    let dep = start + Math.ceil((t - off - start) / h) * h, tomorrow = false;
    if (dep < start) dep = start;
    if (dep > end) { dep = start; tomorrow = true; }
    const eta = dep + off;
    return { from: r.stops[0].name, dep: clock(dep), eta: clock(eta), mins: tomorrow ? null : Math.max(0, Math.round((eta - t) / 60)), headway: Math.round(h / 60), tomorrow };
  }

  // ---------- На живо ----------
  // точки от истински телефони: при няколко сървъра (Vercel) се споделят през базата,
  // за да вижда всеки сървър всички телефони в един автобус
  const pingRate = new Map(), ownPings = new Set(), authRate = new Map();
  let lastPull = Date.now() - 120000, pulling = null;
  async function pullPings() {
    if (!hasKV) return;
    if (pulling) return pulling;
    pulling = (async () => {
      try {
        const list = await kv.zrangeAfter("kr:pings", lastPull);
        const now = Date.now();
        const items = (list || []).filter(m => !ownPings.has(m)).map(m => { try { return JSON.parse(m); } catch { return null; } }).filter(Boolean).sort((a, b) => a.ms - b.ms);
        for (const x of items) {
          if (x.line && byId.has(x.line)) watch([x.line]);
          tracker.ingest({ device: x.d, t: sim.t - (now - x.ms) / 1000, lat: x.lat, lon: x.lon, acc: x.acc, line: x.line, real: true });
          lastPull = Math.max(lastPull, x.ms);
        }
        if (ownPings.size > 5000) ownPings.clear();
        if (Math.random() < 0.05) kv.ztrim("kr:pings", now - 15 * 60000).catch(() => {});
      } catch { /* без база */ }
      finally { pulling = null; }
    })();
    return pulling;
  }
  const shares = new Map(); // споделени пътувания (само в паметта, изтичат след 8 часа)
  const clients = new Set();   // { res, ids:Set, board:[{route, idx}] }
  function livePayload(c) {
    const vehicles = tracker.snapshot(sim.t).filter(v => c.ids.has(v.line));
    return {
      clock: clock(sim.t), speed: state.speed,
      vehicles: vehicles.map(v => ({ id: v.id, line: v.line, lat: v.lat, lon: v.lon, kind: v.kind, phones: v.phones, total: v.total, speed: v.speed, arrived: v.arrived, next: v.next })),
      truth: c.truth ? sim.truth(c.ids) : [],
      arrivals: c.board.map(b => ({ route: b.route, idx: b.idx, list: tracker.arrivals(b.route, b.idx, sim.t).slice(0, 3), estimate: estimate(b.route, b.idx, sim.t), schedule: stopSchedule(b.route, b.idx), official: official(stopSchedule(b.route, b.idx)) }))
    };
  }

  let timer = null;
  function start() {
    if (timer) return;
    let last = Date.now();
    timer = setInterval(() => {
      const now = Date.now();
      const dt = Math.round((now - last) / 1000 * state.speed);
      if (dt > 0) { last = now; advance(Math.min(dt, 120)); }
      if (clients.size && hasKV && Date.now() % 3000 < 1000) pullPings();
      for (const c of clients) {
        if (Date.now() - c.lastWatch > 60000) { watch(c.ids); c.lastWatch = Date.now(); }
        c.res.write(`data: ${JSON.stringify(livePayload(c))}\n\n`);
      }
    }, 1000);
  }
  if (autoStart) start();

  const json = (res, obj, code = 200) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
  const body = req => new Promise((ok, bad) => { let s = ""; req.on("data", c => { s += c; if (s.length > 2e5) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(s || "{}")); } catch (e) { bad(e); } }); });
  const bigBody = req => new Promise((ok, bad) => { let s = ""; req.on("data", c => { s += c; if (s.length > 6e5) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(s || "{}")); } catch (e) { bad(e); } }); });
  // цена на билета от официалното разписание (засега: от началната спирка, напр. Централна автогара София)
  const addPrices = list => { for (const o of list) for (const l of o.legs) if (l.type === "ride") { const r = byId.get(l.route); const pr = r?.prices; if (pr && l.board.idx === 0 && pr[l.alight.idx] != null) l.price = pr[l.alight.idx]; } };
  const pt = s => { const [lat, lon, r] = String(s || "").split(",").map(Number); return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon, r: Math.min(5000, Math.max(150, r || 400)) } : null; };

  let stopsIndex = null;
  function stops() {
    if (stopsIndex) return stopsIndex;
    const m = new Map();
    for (const r of routes) for (const s of r.stops) {
      const k = `${s.name}|${Math.round(s.lat * 200)}|${Math.round(s.lon * 200)}`;
      if (!m.has(k)) m.set(k, { n: s.name, lat: s.lat, lon: s.lon, c: 0 });
      m.get(k).c++;
    }
    return (stopsIndex = [...m.values()]);
  }

  async function handle(req, res, next) {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    if (!p.startsWith("/api/")) return next ? next() : false;
    try {
      const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "?").split(",")[0].trim();
      if (["/api/demand", "/api/reports", "/api/report", "/api/suggest", "/api/stopinfo", "/api/waitme"].includes(p)) {
        const tok = (req.headers.authorization || "").replace(/^Bearer /, "");
        if (p === "/api/suggest" && req.method === "POST") await users.sync();
        const r = await extras.handle(p, url, req, res, { json, body: bigBody, ip, who: () => users.who(tok) });
        if (r !== null) return r;
      }
      if (p === "/api/plan") {
        const from = pt(url.searchParams.get("from")), to = pt(url.searchParams.get("to"));
        if (!from || !to) return json(res, { error: "Изберете откъде и докъде" }, 400);
        from.label = url.searchParams.get("fl") || "Начало"; to.label = url.searchParams.get("tl") || "Цел";
        // време: сега, тръгване в (mode=dep) или пристигане до (mode=arr); at = "2026-12-08T17:30"
        const at = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(url.searchParams.get("at") || "");
        const mode = url.searchParams.get("mode") === "arr" ? "arr" : "dep";
        const start = at ? { day: Date.UTC(+at[1], +at[2] - 1, +at[3]) / 864e5, sec: +at[4] * 3600 + +at[5] * 60 } : null;
        // предпочитания: lesswalk (по-малко ходене), notransfer (без прекачване), notrain (без влак), access (достъпност)
        const pref = new Set((url.searchParams.get("pref") || "").split(",").filter(Boolean));
        const access = pref.has("access"), school = pref.has("student");
        const finish = async r => { addPrices(r); try { await extras.annotate(r); await extras.logDemand(from, to, r, ip); } catch { /* допълнителните данни не спират търсенето */ } return json(res, r); };
        const prefs = { walk: pref.has("lesswalk") ? 2.5 : access ? 1.8 : 1, board: pref.has("notransfer") ? 2400 : access ? 300 : 0, noTrain: pref.has("notrain") };
        const base = router.options(from, to, 3, prefs);
        if (autoStart) await walkPaths(base, 1.2); // пеша по улиците, не направо през сградите
        const clone = () => JSON.parse(JSON.stringify(base));
        if (!start || mode === "dep") return finish(await addSchedules(clone(), start, access, school));
        // „пристигане до“: търсим тръгване, при което пристигаме навреме, възможно най-късно
        const target = start.sec;
        let dep = target - Math.max(...base.map(o => o.mins)) * 60 - 600, out = [];
        for (let k = 0; k < 4; k++) {
          const r = await addSchedules(clone(), { day: start.day, sec: dep }, access, school);
          const ok = r.filter(o => o.end <= target);
          if (ok.length) out = ok;
          const lateBy = Math.min(...r.map(o => o.end)) - target;
          if (lateBy > 0) dep -= lateBy + 300; else if (ok.length && k > 0) break; else dep += Math.min(1800, -lateBy - 120);
        }
        if (!out.length) out = await addSchedules(clone(), { day: start.day, sec: target - Math.max(...base.map(o => o.mins)) * 60 - 3600 }, access, school);
        return finish(out.sort((a, b) => b.end - a.end || a.mins - b.mins));
      }
      if (p === "/api/feeds") return json(res, feeds.list());
      // спирки в видимата част на картата (само при голямо приближение)
      if (p === "/api/stops") {
        const [a, b, c, d] = (url.searchParams.get("bbox") || "").split(",").map(Number);
        if (![a, b, c, d].every(Number.isFinite) || (c - a) * (d - b) > 0.01) return json(res, []);
        return json(res, stops().filter(x => x.lon >= a && x.lon <= c && x.lat >= b && x.lat <= d).slice(0, 400).map(x => ({ n: x.n, lat: x.lat, lon: x.lon, c: x.c })));
      }
      // табло на спирка: кога идват всички линии оттам
      if (p === "/api/stopboard") {
        const q = { lat: +url.searchParams.get("lat"), lon: +url.searchParams.get("lon") };
        const now = sofiaNow(), day = sofiaDay();
        let board = null;
        for (const f of feeds.forPoint(q)) {
          const b = f.departures(q, day, now, 5400);
          if (!b || !b.list.length) continue;
          const upd = feeds.hasRealtime(f.id, "trip_updates") ? feeds.realtimeNow(f.id, "trip_updates") : null;
          board = { stop: b.stop, source: f.name, live: !!upd, list: b.list.map(x => { const u = upd?.updates.get(x.trip); const dl = u && u.delay != null ? Math.round(u.delay / 60) : null; return { line: x.line, type: x.type, color: x.color, head: x.head, dep: hm(x.dep), mins: Math.round((x.dep + (dl || 0) * 60 - now) / 60), delayMin: dl }; }) };
          break;
        }
        if (!board) {
          // няма разписание: линиите от картата и ориентировъчно време
          const [x, y] = toXY(q.lon, q.lat);
          const seen = new Set(), list = [];
          for (const e of near(x, y, 120).sort((a, b) => a.d - b.d)) {
            if (seen.has(e.r.id) || e.i >= e.r.stops.length - 1) continue; seen.add(e.r.id);
            const est = estimate(e.r.id, e.i, now);
            if (est && !est.tomorrow) list.push({ line: e.r.ref || e.r.name, type: e.r.kind, head: e.r.stops[e.r.stops.length - 1].name, dep: est.eta, mins: est.mins, estimated: true });
          }
          const first = near(x, y, 120).sort((a, b) => a.d - b.d)[0];
          board = first ? { stop: first.r.stops[first.i].name, source: null, list: list.sort((a, b) => a.mins - b.mins) } : { stop: null, list: [] };
        }
        return json(res, board);
      }
      // къде е влакът сега (официални данни в реално време)
      if (p === "/api/vehicle") {
        const f = url.searchParams.get("feed"), trip = url.searchParams.get("trip");
        const pos = await feeds.realtime(f, "vehicle_positions");
        const v = pos?.vehicles.find(x => x.trip === trip);
        return json(res, v ? { lat: v.lat, lon: v.lon, bearing: v.bearing ?? null } : { none: true });
      }
      // споделено пътуване на живо: само етап и очаквано пристигане, без GPS на човека
      if (p === "/api/share" && req.method === "POST") {
        const b = await body(req);
        const id = Math.random().toString(36).slice(2, 10);
        const sh = { at: Date.now(), data: { title: String(b.title || "").slice(0, 120), legs: (b.legs || []).slice(0, 20), active: b.active ?? 0, eta: b.eta || null, status: b.status || "", lang: b.lang } };
        shares.set(id, sh);
        if (hasKV) await kv.set(`kr:share:${id}`, sh, 8 * 3600).catch(() => {});
        return json(res, { id });
      }
      const sm = /^\/api\/share\/([a-z0-9]{6,12})$/.exec(p);
      if (sm) {
        let sh = shares.get(sm[1]);
        if (hasKV) { try { sh = (await kv.get(`kr:share:${sm[1]}`)) || sh; } catch { /* */ } }
        if (!sh || Date.now() - sh.at > 8 * 3600e3) return json(res, { error: "Споделянето е изтекло." }, 404);
        if (req.method === "PUT") { const b = await body(req); Object.assign(sh.data, { active: b.active, eta: b.eta, status: String(b.status || "").slice(0, 200), updated: Date.now() }); shares.set(sm[1], sh); if (hasKV) await kv.set(`kr:share:${sm[1]}`, sh, 8 * 3600).catch(() => {}); return json(res, { ok: true }); }
        if (req.method === "DELETE") { shares.delete(sm[1]); if (hasKV) await kv.del(`kr:share:${sm[1]}`).catch(() => {}); return json(res, { ok: true }); }
        return json(res, sh.data);
      }
      if (p === "/api/search") {
        const q = norm(url.searchParams.get("q") || "");
        if (q.length < 2) return json(res, []);
        const st = settlements.filter(x => x.q.startsWith(q)).sort((a, b) => (b.p || 0) - (a.p || 0)).slice(0, 5)
          .map(x => ({ label: `${x.t} ${x.n}`, sub: `обл. ${x.o}`, icon: x.k === "village" ? "village" : "city", lat: x.lat, lon: x.lon }));
        const sp = stops().filter(x => norm(x.n).includes(q)).sort((a, b) => b.c - a.c).slice(0, 4)
          .map(x => ({ label: x.n, sub: `спирка · ${x.c} ${x.c === 1 ? "линия" : "линии"}`, icon: "stop", lat: x.lat, lon: x.lon }));
        const rs = router.stations.filter(x => norm(x.name).startsWith(q)).slice(0, 3).map(x => ({ label: `гара ${x.name}`, sub: "жп гара", icon: "station", lat: x.lat, lon: x.lon }));
        return json(res, [...st, ...rs, ...sp]);
      }
      if (p === "/api/nearest") {
        const lat = +url.searchParams.get("lat"), lon = +url.searchParams.get("lon");
        let b = null;
        for (const x of settlements) { const d = Math.hypot((x.lat - lat) * 111, (x.lon - lon) * 82); if (!b || d < b.d) b = { x, d }; }
        return json(res, { label: b && b.d < 2.5 ? `${b.x.t} ${b.x.n}` : b ? `Точка край ${b.x.t} ${b.x.n}` : "Точка на картата" });
      }
      // ---------- профили ----------
      const token = (req.headers.authorization || "").replace(/^Bearer /, "");
      // защита от налучкване на пароли: до 10 опита за вход/регистрация на минута от един адрес
      if ((p === "/api/login" || p === "/api/register") && req.method === "POST") {
        const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "?").split(",")[0].trim();
        const now = Date.now(), arr = (authRate.get(ip) || []).filter(x => now - x < 60000);
        if (arr.length >= 10) return json(res, { error: "Твърде много опити. Опитайте отново след минута." }, 429);
        arr.push(now); authRate.set(ip, arr);
      }
      if (["/api/register", "/api/login", "/api/logout", "/api/me"].includes(p)) await users.sync();
      // веднъж на ден (Vercel Cron): ново сглобяване, за да се свалят новите разписания
      if (p === "/api/cron") {
        if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return json(res, { error: "forbidden" }, 401);
        if (!process.env.DEPLOY_HOOK_URL) return json(res, { ok: false, note: "Няма DEPLOY_HOOK_URL" });
        const r = await fetch(process.env.DEPLOY_HOOK_URL, { method: "POST" });
        return json(res, { ok: r.ok });
      }
      if (p === "/api/register" && req.method === "POST") { const b = await body(req); const r = users.register(b.name, b.password); await users.pending; return json(res, r, r.error ? 400 : 200); }
      if (p === "/api/login" && req.method === "POST") { const b = await body(req); const r = users.login(b.name, b.password); await users.pending; return json(res, r, r.error ? 401 : 200); }
      if (p === "/api/logout" && req.method === "POST") { users.logout(token); await users.pending; return json(res, { ok: true }); }
      if (p === "/api/me" && req.method === "GET") { const w = users.who(token); return w ? json(res, { name: w.name, data: w.user.data }) : json(res, { error: "Не сте влезли." }, 401); }
      if (p === "/api/me" && req.method === "PUT") { const b = await body(req); const r = users.update(token, b); await users.pending; return json(res, r, r.error ? 401 : 200); }
      if (p === "/api/me" && req.method === "DELETE") { const r = users.remove(token); await users.pending; return json(res, r, r.error ? 401 : 200); }
      if (p === "/api/stops") return json(res, stops());
      if (p === "/api/routes") return json(res, routes.map(r => ({ id: r.id, name: r.name, ref: r.ref, kind: r.kind, stops: r.stops.length })));
      if (p.startsWith("/api/route/")) { const r = byId.get(decodeURIComponent(p.slice(11))); return r ? json(res, routePublic(r)) : json(res, { error: "Няма такава линия" }, 404); }
      if (p === "/api/live") {
        const ids = new Set((url.searchParams.get("routes") || "").split(",").filter(id => byId.has(id)).slice(0, 1));
        const board = (url.searchParams.get("board") || "").split(",").map(x => { const [route, idx] = x.split(":"); return { route, idx: +idx }; }).filter(b => byId.has(b.route) && byId.get(b.route).stops[b.idx]);
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        watch(ids, new Map(board.map(b => [b.route, b.idx])));
        const c = { res, ids, board, truth: url.searchParams.get("truth") === "1", lastWatch: Date.now() };
        res.write(`data: ${JSON.stringify(livePayload(c))}\n\n`);
        clients.add(c);
        req.on("close", () => clients.delete(c));
        return true;
      }
      if (p === "/api/ping" && req.method === "POST") {
        const b = await body(req);
        if (typeof b.lat !== "number" || typeof b.lon !== "number" || !b.device) return json(res, { error: "Липсват координати" }, 400);
        const device = "r-" + String(b.device).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16);
        // най-много една точка на 1,5 секунди от едно устройство
        const lastP = pingRate.get(device) || 0;
        if (Date.now() - lastP < 1500) return json(res, { error: "Твърде често" }, 429);
        pingRate.set(device, Date.now());
        const line = b.line && byId.has(b.line) ? b.line : null;
        if (line) watch([line]);
        const raw = { d: device, lat: b.lat, lon: b.lon, acc: Number.isFinite(b.acc) ? b.acc : null, line, ms: Date.now() };
        await pullPings();
        const why = tracker.ingest({ device, t: sim.t, lat: raw.lat, lon: raw.lon, acc: raw.acc, line, real: true });
        if (!why && hasKV) { const m = JSON.stringify(raw); ownPings.add(m); kv.zadd("kr:pings", raw.ms, m).catch(() => {}); }
        const d = tracker.devices.get(device);
        if (d?.line) tracker.update(sim.t, new Set([d.line]));
        let next = null;
        if (d?.vehicle?.kind === "bus") {
          const r = byId.get(d.line);
          const pr = tracker.predict(r, d.vehicle, sim.t).find(x => !x.passed);
          if (pr) next = { name: r.stops[pr.idx].name, eta: clock(pr.eta), mins: Math.max(0, Math.round((pr.eta - sim.t) / 60)) };
        }
        return json(res, { ok: !why, rejected: why || null, line: d?.line || null, lineName: d?.line ? byId.get(d.line)?.name : null, group: d?.vehicle?.id || null, kind: d?.vehicle?.kind || null,
          phones: d?.vehicle ? [...d.vehicle.members.values()].filter(m => m.confirmed).length : 0, confidence: d?.vehicle ? tracker.confidence(d.vehicle, sim.t) : 0, speedKmh: d ? Math.round(Math.max(0, d.speed) * 3.6) : 0, next });
      }
      if (p === "/api/control" && req.method === "POST") {
        const b = await body(req);
        if (b.speed != null) state.speed = [1, 5, 20].includes(+b.speed) ? +b.speed : 1;
        return json(res, { ok: true, speed: state.speed });
      }
      return json(res, { error: "Няма такъв адрес" }, 404);
    } catch (e) {
      if (e instanceof SyntaxError) return json(res, { error: "Невалидни данни (очаква се JSON)." }, 400);
      console.error(e);
      return json(res, { error: "Вътрешна грешка на сървъра." }, 500);
    }
  }

  return { handle, advance, watch, router, users, tracker, sim, routes, byId, state };
}
