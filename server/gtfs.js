// Истински разписания от Националната точка за достъп (НТД, sipbg.gov.bg/bgnap).
// Там общините и БДЖ публикуват разписанията си във формат GTFS. Сървърът:
//  1) при старт и после на всеки 12 часа проверява каталога на НТД за нови файлове;
//  2) сваля само променените, преработва ги в малък файл в папка data-gtfs/ и ги ползва веднага;
//  3) нов град или нов превозвач в каталога се добавя сам, без промяна в кода.
// Данните в реално време (закъснения на влаковете) идват от същото място, във формат GTFS-Realtime.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export const NAP = "https://sipbg.gov.bg/bgnap/portal";
const UA = { "User-Agent": "KadeEReysat/1.0 (NOIT demo)" };
const CHECK_EVERY = 12 * 3600 * 1000;
const TRANSFER = 5 * 60;
const DAY = 86400;

// ---------- ZIP и CSV без допълнителни библиотеки ----------
function readZip(buf, wanted) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error("невалиден zip");
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const out = {};
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nl).split("/").pop();
    if (wanted.includes(name)) {
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
      const raw = buf.subarray(start, start + size);
      out[name] = (method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8").replace(/^﻿/, "");
    }
    p += 46 + nl + xl + cl;
  }
  return out;
}
function splitLine(line) {
  if (!line.includes('"')) return line.split(",");
  const out = []; let f = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ",") { out.push(f); f = ""; } else f += c;
  }
  out.push(f);
  return out;
}
// обхожда редовете, без да прави обекти за всеки ред (важно за големите файлове на София)
function eachRow(text, fn) {
  if (!text) return;
  let i = text.indexOf("\n");
  const head = splitLine(text.slice(0, i).replace(/\r$/, "").trim());
  const col = Object.fromEntries(head.map((h, k) => [h.trim(), k]));
  let start = i + 1;
  while (start < text.length) {
    let end = text.indexOf("\n", start); if (end < 0) end = text.length;
    const line = text.slice(start, end).replace(/\r$/, "");
    if (line) fn(splitLine(line), col);
    start = end + 1;
  }
}
const rows = text => { const out = []; eachRow(text, (r, c) => out.push(Object.fromEntries(Object.keys(c).map(k => [k, r[c[k]] ?? ""])))); return out; };
const secs = t => { const [h, m, s] = t.split(":"); return +h * 3600 + +m * 60 + (+s || 0); };
const ymd = s => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) / 1000 / DAY;

const KIND = { 0: "трамвай", 1: "метро", 2: "влак", 3: "автобус", 11: "тролейбус", 800: "тролейбус", 900: "трамвай", 400: "метро", 401: "метро", 700: "автобус", 704: "автобус" };
const TRAIN = { PV: "ПВ", BV: "БВ", KPV: "КПВ", MBV: "МБВ", MPV: "МПВ", BVE: "БВЕ", SV: "СВ", PVS: "ПВ" };
function trainType(r) {
  const m = /BDZ-([A-Z]+)_/.exec(r.route_id);
  if (m && TRAIN[m[1]]) return TRAIN[m[1]];
  const w = (r.route_long_name || "").toLowerCase();
  return /бърз/.test(w) ? "БВ" : /пътнически/.test(w) ? "ПВ" : /експрес/.test(w) ? "Експрес" : "Влак";
}

// GTFS → компактни данни
export function buildFeed(zipBuf, meta = {}) {
  const F = readZip(zipBuf, ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt", "calendar_dates.txt", "calendar.txt", "feed_info.txt"]);
  const stopIdx = new Map(), stops = [];
  eachRow(F["stops.txt"], (r, c) => {
    const lt = r[c.location_type]; if (lt && lt !== "0") return;
    stopIdx.set(r[c.stop_id], stops.length);
    stops.push([(r[c.stop_name] || "").trim(), +(+r[c.stop_lat]).toFixed(5), +(+r[c.stop_lon]).toFixed(5), +r[c.wheelchair_boarding] || 0]);
  });
  const routes = new Map();
  for (const r of rows(F["routes.txt"])) {
    const type = +r.route_type;
    const isTrain = type === 2 || (type >= 100 && type < 200);
    routes.set(r.route_id, { n: isTrain ? (r.route_short_name || "").replace(/^[A-Za-zА-Яа-я]+\s+(?=\d)/, "") : (r.route_short_name || r.route_long_name || "").trim(),
      t: isTrain ? trainType(r) : KIND[type] || "автобус", train: isTrain, c: r.route_color ? "#" + r.route_color : "" });
  }
  // дни на движение
  const service = new Map();
  const add = (id, d, on) => { if (!service.has(id)) service.set(id, new Set()); on ? service.get(id).add(d) : service.get(id).delete(d); };
  const wd = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  for (const c of rows(F["calendar.txt"] || "")) for (let d = ymd(c.start_date); d <= ymd(c.end_date); d++) if (c[wd[(d + 4) % 7]] === "1") add(c.service_id, d, true);
  eachRow(F["calendar_dates.txt"], (r, c) => add(r[c.service_id], ymd(r[c.date]), r[c.exception_type] === "1"));
  let first = Infinity, last = -Infinity;
  for (const s of service.values()) for (const d of s) { if (d < first) first = d; if (d > last) last = d; }
  const svcIdx = new Map(), services = [];
  for (const [id, set] of service) {
    if (!set.size) continue;
    const b = Buffer.alloc(Math.ceil((last - first + 1) / 8));
    for (const d of set) { const k = d - first; b[k >> 3] |= 1 << (k & 7); }
    svcIdx.set(id, services.length); services.push(b.toString("base64"));
  }
  // спирки по курсове
  const times = new Map();
  eachRow(F["stop_times.txt"], (r, c) => {
    const s = stopIdx.get(r[c.stop_id]); if (s == null) return;
    const a = r[c.arrival_time] || r[c.departure_time], d = r[c.departure_time] || r[c.arrival_time];
    if (!a) return;
    let t = times.get(r[c.trip_id]); if (!t) times.set(r[c.trip_id], t = []);
    t.push(+r[c.stop_sequence], s, Math.round(secs(a) / 60), Math.round(secs(d) / 60));
  });
  const trips = [], routeKeys = [...routes.keys()], rIdx = new Map(routeKeys.map((k, i) => [k, i]));
  eachRow(F["trips.txt"], (r, c) => {
    const t = times.get(r[c.trip_id]), v = svcIdx.get(r[c.service_id]), ri = rIdx.get(r[c.route_id]);
    if (!t || t.length < 8 || v == null || ri == null) return;
    const q = []; for (let k = 0; k < t.length; k += 4) q.push([t[k], t[k + 1], t[k + 2], t[k + 3]]);
    q.sort((a, b) => a[0] - b[0]);
    const s = []; for (const x of q) s.push(x[1], x[2], x[3]);
    trips.push([r[c.trip_id], ri, v, s, (r[c.trip_headsign] || "").trim(), +r[c.wheelchair_accessible] || 0]);
  });
  let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
  for (const s of stops) { minLat = Math.min(minLat, s[1]); maxLat = Math.max(maxLat, s[1]); minLon = Math.min(minLon, s[2]); maxLon = Math.max(maxLon, s[2]); }
  const fi = rows(F["feed_info.txt"] || "")[0] || {};
  return { v: 3, ...meta, fetched: new Date().toISOString(), first, last, validFrom: fi.feed_start_date || "", validTo: fi.feed_end_date || "",
    bbox: [minLon, minLat, maxLon, maxLat], routes: routeKeys.map(k => routes.get(k)), services, stops, trips };
}

const dist = (a, b) => Math.hypot((a.lon - b.lon) * 81800, (a.lat - b.lat) * 110540);
const norm = s => String(s || "").toLowerCase().replace(/[„“"().-]/g, " ").replace(/\b(гара|спирка|разпределителна|пътническа|метростанция)\b/g, " ").replace(/\s+/g, " ").trim();
const LAT = { а: "a", в: "b", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", х: "x", у: "y" };
const normRef = s => String(s || "").toLowerCase().replace(/^(тб|тм)\s*/i, "").replace(/\s+/g, "").replace(/[авекмнорстху]/g, ch => LAT[ch]);

export class Feed {
  constructor(data) {
    this.data = data;
    this.id = data.id; this.name = data.name;
    this.isTrain = data.routes.length > 0 && data.routes.every(r => r.train);
    this.stops = data.stops.map(([n, lat, lon, wb]) => ({ n, lat, lon, wb }));
    this.svc = data.services.map(b => Buffer.from(b, "base64"));
    this.trips = data.trips.map(([id, r, v, s, h, w, sc]) => ({ id, r: data.routes[r], v, s, h, w, sc: sc || 0 }));
    this.hasAccess = this.trips.some(t => t.w === 1);
    this.lines = new Set(this.trips.map(t => t.r.line).filter(Boolean)); // официални линии с поне един курс
    this.byStop = new Map();
    this.trips.forEach((t, i) => { for (let k = 0; k < t.s.length; k += 3) { const s = t.s[k]; let a = this.byStop.get(s); if (!a) this.byStop.set(s, a = []); a.push(i); } });
    this.byId = new Map(this.trips.map((t, i) => [t.id, i]));
    // решетка за бързо търсене на спирки
    this.grid = new Map();
    this.stops.forEach((s, i) => { const k = `${Math.floor(s.lat * 100)}|${Math.floor(s.lon * 100)}`; let a = this.grid.get(k); if (!a) this.grid.set(k, a = []); a.push(i); });
    this.cache = new Map();
  }
  covers(p) { const [a, b, c, d] = this.data.bbox; return p.lon >= a - .02 && p.lon <= c + .02 && p.lat >= b - .02 && p.lat <= d + .02; }
  runs(t, day) { const k = day - this.data.first; const b = this.svc[t.v]; return k >= 0 && k <= this.data.last - this.data.first && (b[k >> 3] >> (k & 7)) & 1; }
  near(p, rad) {
    const out = [], la = Math.floor(p.lat * 100), lo = Math.floor(p.lon * 100), n = Math.ceil(rad / 800);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const s of this.grid.get(`${la + i}|${lo + j}`) || []) { const d = dist(this.stops[s], p); if (d <= rad) out.push([s, d]); }
    return out.sort((a, b) => a[1] - b[1]);
  }
  // спирките от разписанието, които отговарят на спирка/гара от картата
  match(st, rad = 700) {
    const key = `${st.lat},${st.lon},${rad}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const n = norm(st.name);
    const out = this.near(st, Math.max(rad, 3000)).filter(([s, d]) => this.byStop.has(s) && (d < rad || (n && norm(this.stops[s].n) === n))).map(x => x[0]);
    this.cache.set(key, out);
    return out;
  }
  leg(t, a, b, off) { // a, b: позиции в t.s (кратни на 3)
    return { trip: t.id, access: t.w, train: `${t.r.t} ${t.r.n}`, type: t.r.t, number: t.r.n, head: t.h, from: this.stops[t.s[a]].n, to: this.stops[t.s[b]].n,
      dep: t.s[a + 2] * 60 + off, arr: t.s[b + 1] * 60 + off, stops: (b - a) / 3 };
  }
  // следващите директни курсове между две спирки (за автобуси, трамваи и т.н.); ref = номер на линията
  nextDirect(fromSt, toSt, day, after, ref, n = 3, access = false, lineId = null, school = false, window = 20 * 3600) {
    const A = new Set(this.match(fromSt, 160)), B = new Set(this.match(toSt, 160));
    if (!A.size || !B.size) return [];
    const want = ref ? normRef(ref) : null;
    const cand = new Set(); for (const s of A) for (const ti of this.byStop.get(s) || []) cand.add(ti);
    const out = [];
    for (const ti of cand) {
      const t = this.trips[ti];
      if (want && normRef(t.r.n) !== want) continue;
      if (access && this.hasAccess && t.w !== 1) continue;
      // официалните линии (OFF-…) вземат само своите курсове, а не на съседна линия със същите спирки
      if (lineId && String(lineId).startsWith("OFF-") && t.r.line && t.r.line !== lineId) continue;
      if (t.sc && !school) continue; // курс само в учебни дни: показва се в режим „ученик“
      for (let a = 0; a < t.s.length; a += 3) {
        if (!A.has(t.s[a])) continue;
        let b = -1; for (let k = a + 3; k < t.s.length; k += 3) if (B.has(t.s[k])) { b = k; break; }
        if (b < 0) break;
        for (const dd of [-1, 0, 1]) {
          if (!this.runs(t, day + dd)) continue;
          const dep = t.s[a + 2] * 60 + dd * DAY;
          if (dep >= after && dep <= after + window) out.push({ ...this.leg(t, a, b, dd * DAY), school: t.sc ? 1 : 0 });
        }
        break;
      }
    }
    out.sort((x, y) => x.dep - y.dep);
    const seen = new Set();
    return out.filter(x => !seen.has(x.dep) && seen.add(x.dep)).slice(0, n);
  }
  // табло на спирка: всички курсове от близките спирки в следващите `span` секунди
  departures(p, day, after, span = 3600, rad = 120) {
    const near = this.near(p, rad).filter(([s]) => this.byStop.has(s)).map(x => x[0]);
    if (!near.length) return null;
    const set = new Set(near), out = [];
    const seen = new Set();
    for (const s of near) for (const ti of this.byStop.get(s)) {
      if (seen.has(ti)) continue; seen.add(ti);
      const t = this.trips[ti];
      for (let k = 0; k + 3 < t.s.length; k += 3) {
        if (!set.has(t.s[k])) continue;
        for (const dd of [-1, 0]) {
          if (!this.runs(t, day + dd)) continue;
          const dep = t.s[k + 2] * 60 + dd * DAY;
          if (dep >= after - 60 && dep <= after + span) out.push({ trip: t.id, line: t.r.n, type: t.r.t, color: t.r.c, head: t.h || this.stops[t.s[t.s.length - 3]].n, dep, access: t.w });
        }
        break;
      }
    }
    out.sort((a, b) => a.dep - b.dep);
    return { stop: this.stops[near[0]].n, list: out.slice(0, 40) };
  }
  // най-ранното пристигане с прекачвания (алгоритъм „Connection Scan“) – за влаковете
  connect(fromSt, toSt, day, after) {
    const A = this.match(fromSt), B = new Set(this.match(toSt));
    if (!A.length || !B.size) return null;
    const conns = [];
    for (let dd = -1; dd <= 1; dd++) {
      const off = dd * DAY;
      this.trips.forEach((t, ti) => {
        if (!this.runs(t, day + dd)) return;
        for (let k = 0; k + 3 < t.s.length; k += 3) {
          const dep = t.s[k + 2] * 60 + off, arr = t.s[k + 4] * 60 + off;
          if (dep >= after && dep <= after + 30 * 3600) conns.push([dep, arr, t.s[k], t.s[k + 3], ti, k, off]);
        }
      });
    }
    conns.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const S = new Map(), from = new Map(), tripIn = new Map();
    for (const a of A) S.set(a, after);
    let best = Infinity, bestStop = -1;
    for (const c of conns) {
      if (c[0] >= best) break;
      const tk = `${c[4]}|${c[6]}`, onTrip = tripIn.has(tk), reach = S.get(c[2]);
      const can = reach != null && (A.includes(c[2]) ? reach <= c[0] : reach + TRANSFER <= c[0]);
      if (!onTrip && !can) continue;
      if (!onTrip) tripIn.set(tk, c);
      if (c[1] < (S.get(c[3]) ?? Infinity)) { S.set(c[3], c[1]); from.set(c[3], [tripIn.get(tk), c]); if (B.has(c[3]) && c[1] < best) { best = c[1]; bestStop = c[3]; } }
    }
    if (bestStop < 0) return null;
    // ако има директен влак, който пристига до 30 мин по-късно, по-добре без прекачване
    let direct = null; const seen = new Map();
    for (const c of conns) { const tk = `${c[4]}|${c[6]}`; if (A.includes(c[2]) && !seen.has(tk)) seen.set(tk, c); if (seen.has(tk) && B.has(c[3]) && c[1] <= best + 1800 && (!direct || c[1] < direct[1][1])) direct = [seen.get(tk), c]; }
    let legs = [];
    if (direct) legs = [this.leg(this.trips[direct[0][4]], direct[0][5], direct[1][5] + 3, direct[0][6])];
    else {
      let s = bestStop;
      for (let g = 0; g < 12 && from.has(s); g++) { const [en, ex] = from.get(s); legs.unshift(this.leg(this.trips[en[4]], en[5], ex[5] + 3, en[6])); s = en[2]; if (A.includes(s)) break; }
      for (let i = legs.length - 1; i > 0; i--) if (legs[i].train === legs[i - 1].train) { legs[i - 1].to = legs[i].to; legs[i - 1].arr = legs[i].arr; legs[i - 1].stops += legs[i].stops; legs.splice(i, 1); }
    }
    return legs.length ? { dep: legs[0].dep, arr: legs[legs.length - 1].arr, legs } : null;
  }
  info() { return { id: this.id, name: this.name, region: this.data.region, fetched: this.data.fetched, file: this.data.fileCreated, validFrom: this.data.validFrom, validTo: this.data.validTo, trips: this.trips.length, stops: this.stops.length }; }
}

// Официални разписания, които не са в Националната точка за достъп (папка data-official/):
// същият вид данни като при GTFS, за да работят еднакво в търсенето и в таблото на спирката.
export function officialFeed(data, id) {
  const DAY = 86400000, today = Math.floor(Date.now() / DAY), first = today - 7, last = today + 400;
  const bits = test => { const b = Buffer.alloc(Math.ceil((last - first + 1) / 8)); for (let d = first; d <= last; d++) if (test((d + 4) % 7)) { const k = d - first; b[k >> 3] |= 1 << (k & 7); } return b.toString("base64"); };
  const services = [bits(w => w >= 1 && w <= 5), bits(w => w === 0 || w === 6)]; // делник, събота и неделя
  // „15:30@15“ = само в определени дни от седмицата (0 = неделя, 1 = понеделник … 6 = събота)
  const masks = new Map();
  const serviceFor = (t, v) => { const m = t.split("@")[1]; if (!m) return v; if (!masks.has(m)) { masks.set(m, services.length); services.push(bits(w => m.includes(String(w)))); } return masks.get(m); };
  const stops = [], key = new Map();
  const sid = s => { const k = `${s.n}|${s.lat}|${s.lon}`; if (!key.has(k)) { key.set(k, stops.length); stops.push([s.n, s.lat, s.lon, 0]); } return key.get(k); };
  const routes = [], trips = [];
  const min = t => { const [h, m] = t.replace("*", "").split("@")[0].split(":").map(Number); return h * 60 + m; };
  // формат v2: всеки курс има свои дни (d = пн…нд, напр. "1111100") и минути до всяка спирка (o)
  if (data.v === 2) {
    const dm = new Map();
    const svc = d => { if (!dm.has(d)) { dm.set(d, services.length); services.push(bits(w => d[(w + 6) % 7] === "1")); } return dm.get(d); };
    for (const l of data.lines) {
      const ri = routes.length; routes.push({ n: "", t: "автобус", train: false, c: "", op: l.operator || "", line: l.id });
      for (const tr of l.trips) {
        const dep = min(tr.t), s = [];
        l.stops.forEach((st, i) => { const a = dep + tr.o[i]; s.push(sid(st), a, a); });
        trips.push([`${l.id}-${tr.t}-${tr.d}${tr.s ? "-s" : ""}`, ri, svc(tr.d), s, `${l.stops.at(-1).n}${l.operator ? ` (${l.operator})` : ""}`, 0, tr.s ? 1 : 0]);
      }
    }
  } else {
  // star: какво значи * в разписанието (по подразбиране „през Равадиново“, +10 мин, както е за Созопол)
  const star = data.star || { extra: 10, label: "през Равадиново" };
  data.lines.forEach((l, li) => {
    const dir = l.dir || (li === 0 ? "from" : "back");
    const table = l.tt ? data.timetables[l.tt] : data.timetable;
    for (const [op, days] of Object.entries(table || {})) {
      const ri = routes.length; routes.push({ n: "", t: "автобус", train: false, c: "", op, line: l.id });
      for (const [dt, v] of [["weekday", 0], ["weekend", 1]]) for (const t of (days[dt]?.[dir] || "").split(/\s+/).filter(Boolean)) {
        const extra = t.includes("*") ? star.extra : 0, dep = min(t), s = [];
        l.stops.forEach((st, i) => { const a = dep + l.offsets[i] + (i ? extra : 0); s.push(sid(st), a, a); });
        trips.push([`${l.id}-${op}-${dt}-${t}`, ri, serviceFor(t, v), s, `${l.stops.at(-1).n} (${op}${t.includes("*") && star.label ? ", " + star.label : ""})`, 0]);
      }
    }
  });
  }
  let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
  for (const s of stops) { minLat = Math.min(minLat, s[1]); maxLat = Math.max(maxLat, s[1]); minLon = Math.min(minLon, s[2]); maxLon = Math.max(maxLon, s[2]); }
  return new Feed({ v: 3, id, name: data.name || data.lines[0]?.name || id, region: "", fetched: new Date().toISOString(), first, last, validFrom: "", validTo: "",
    bbox: [minLon, minLat, maxLon, maxLat], routes, services, stops, trips });
}

// ---------- GTFS-Realtime: малък декодер на protobuf (само полетата, които ползваме) ----------
function pb(buf, fn) {
  let p = 0;
  // дълги (отрицателни) числа: пазим долните 32 бита, за да получим правилно int32
  const varint = () => { let r = 0, m = 1, b, n = 0, lo = 0; do { b = buf[p++]; if (n < 5) lo = (lo | ((b & 0x7f) << (7 * n))) >>> 0; r += (b & 0x7f) * m; m *= 128; n++; } while (b & 0x80); return n > 5 ? lo : r; };
  while (p < buf.length) {
    const key = varint(), f = Math.floor(key / 8), w = key & 7;
    if (w === 0) fn(f, varint(), w);
    else if (w === 2) { const l = varint(); fn(f, buf.subarray(p, p + l), w); p += l; }
    else if (w === 5) { fn(f, buf.readFloatLE(p), w); p += 4; }
    else if (w === 1) { fn(f, Number(buf.readBigInt64LE(p)), w); p += 8; }
    else break;
  }
}
const int32 = v => (v > 0x7fffffff ? v - 0x100000000 : v);
const str = b => Buffer.from(b).toString("utf8");
export function decodeRealtime(buf) {
  const updates = new Map(), vehicles = [];
  pb(buf, (f, v, w) => {
    if (f !== 2 || w !== 2) return;
    pb(v, (ef, ev, ew) => {
      if (ew !== 2) return;
      if (ef === 3) { // TripUpdate
        let trip = "", route = "", delay = null; const st = [];
        pb(ev, (tf, tv, tw) => {
          if (tf === 1 && tw === 2) pb(tv, (df, dv, dw) => { if (df === 1 && dw === 2) trip = str(dv); if (df === 5 && dw === 2) route = str(dv); });
          if (tf === 5 && tw === 0) delay = int32(tv);
          if (tf === 2 && tw === 2) { const u = {}; pb(tv, (uf, uv, uw) => { if (uf === 1 && uw === 0) u.seq = uv; if (uf === 4 && uw === 2) u.stop = str(uv); if ((uf === 2 || uf === 3) && uw === 2) pb(uv, (xf, xv, xw) => { if (xf === 1 && xw === 0) u.delay = int32(xv); }); }); st.push(u); }
        });
        if (delay == null) delay = st.find(u => u.delay != null)?.delay ?? null;
        if (trip) updates.set(trip, { route, delay, stops: st });
      }
      if (ef === 4) { // VehiclePosition
        const veh = {};
        pb(ev, (vf, vv, vw) => {
          if (vf === 1 && vw === 2) pb(vv, (df, dv, dw) => { if (df === 1 && dw === 2) veh.trip = str(dv); if (df === 5 && dw === 2) veh.route = str(dv); });
          if (vf === 2 && vw === 2) pb(vv, (pf, pv) => { if (pf === 1) veh.lat = pv; if (pf === 2) veh.lon = pv; if (pf === 3) veh.bearing = pv; if (pf === 5) veh.speed = pv; });
          if (vf === 8 && vw === 2) pb(vv, (df, dv, dw) => { if ((df === 1 || df === 2) && dw === 2) veh.id = veh.id || str(dv); });
          if (vf === 5 && vw === 0) veh.ts = vv;
        });
        if (veh.lat) vehicles.push(veh);
      }
    });
  });
  return { updates, vehicles };
}

// ---------- Връзка с НТД: каталог, сваляне, автоматично обновяване ----------
const getJSON = async p => { const r = await fetch(NAP + p, { headers: UA }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };

// GTFS_SKIP: по желание, регулярен израз за пропускане на големи набори (напр. "София") при малко памет на сървъра
const SKIP = process.env.GTFS_SKIP ? new RegExp(process.env.GTFS_SKIP, "i") : null;

export class FeedStore {
  constructor(dir, log = console.log) {
    this.dir = dir; this.log = log; this.feeds = new Map(); this.rt = new Map();
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* само за четене */ }
    try { this.rt = new Map(Object.entries(JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")).rt || {})); } catch { /* още няма */ }
    for (const f of fs.readdirSync(dir)) if (f.endsWith(".json") && f !== "index.json") {
      try { const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); if (d.v === 3 && !(SKIP && SKIP.test(d.name))) this.feeds.set(d.id, new Feed(d)); } catch (e) { log(`Разписания: файлът ${f} не се чете (${e.message}).`); }
    }
  }
  get trains() { return [...this.feeds.values()].find(f => f.isTrain) || null; }
  forPoint(p) { return [...this.feeds.values()].filter(f => !f.isTrain && f.covers(p)); }
  list() { return [...this.feeds.values()].map(f => f.info()); }
  async update() {
    let added = 0, changed = 0;
    try {
      const datasets = await getJSON("/api/catalog/datasets/");
      for (const d of datasets) {
        if (!d.is_active || (SKIP && SKIP.test(d.name))) continue;
        try {
          const subs = await getJSON(`/api/catalog/datasets/${d.id}/subsets?locale=bg`);
          const st = subs.find(s => s.format === "gtfs-static" && s.is_active !== false);
          const rts = subs.filter(s => s.format === "gtfs-realtime").map(s => ({ id: s.id, type: s.type }));
          if (rts.length) this.rt.set(d.id, rts);
          if (!st) continue;
          const files = await getJSON(`/api/catalog/subsets/${st.id}/files?format=gtfs-static`);
          if (!files.length) continue;
          const latest = files.reduce((a, b) => new Date(b.created_at) > new Date(a.created_at) ? b : a);
          const have = this.feeds.get(d.id);
          if (have && have.data.fileId === latest.id) continue;
          const r = await fetch(`${NAP}/api/catalog/files/${latest.id}/download`, { headers: UA });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const data = buildFeed(Buffer.from(await r.arrayBuffer()), { id: d.id, name: st.dataset?.name || d.name, region: (st.dataset?.regions || d.regions || []).join(", "), fileId: latest.id, fileCreated: latest.created_at });
          if (!data.trips.length) continue;
          fs.writeFileSync(path.join(this.dir, `${d.id}.json`), JSON.stringify(data));
          have ? changed++ : added++;
          this.feeds.set(d.id, new Feed(data));
          this.log(`Разписания: ${have ? "обновено" : "добавено"} „${data.name}“ (${data.trips.length} курса).`);
        } catch (e) { this.log(`Разписания: „${d.name}“ не се обнови (${e.message}).`); }
      }
      try { fs.writeFileSync(path.join(this.dir, "index.json"), JSON.stringify({ updated: new Date().toISOString(), rt: Object.fromEntries(this.rt) })); } catch { /* */ }
      this.log(`Разписания: проверката приключи. Нови: ${added}, обновени: ${changed}, общо: ${this.feeds.size}.`);
    } catch (e) { this.log(`Разписания: няма връзка с Националната точка за достъп (${e.message}). Ползват се последните запазени.`); }
  }
  auto() { this.update(); setInterval(() => this.update(), CHECK_EVERY).unref?.(); }
  // последните получени данни в реално време, без чакане (и пуска опресняване във фона)
  realtimeNow(feedId, type) { this.realtime(feedId, type).catch(() => {}); return this.rtCache?.get(`${feedId}|${type}`)?.data || null; }
  hasRealtime(feedId, type) { return (this.rt.get(feedId) || []).some(s => s.type === type); }
  // данни в реално време (с кеш 45 секунди)
  async realtime(feedId, type = "trip_updates") {
    const sub = (this.rt.get(feedId) || []).find(s => s.type === type);
    if (!sub) return null;
    const key = `${feedId}|${type}`, c = this.rtCache?.get(key);
    if (c && Date.now() - c.at < 45000) return c.data;
    this.rtCache ??= new Map(); this.rtPending ??= new Map();
    if (this.rtPending.has(key)) return this.rtPending.get(key);
    const job = this.fetchRealtime(sub, key, c).finally(() => this.rtPending.delete(key));
    this.rtPending.set(key, job);
    return job;
  }
  async fetchRealtime(sub, key, c) {
    try {
      const r = await fetch(`${NAP}/api/catalog/subsets/${sub.id}/realtime-download`, { headers: UA });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = decodeRealtime(Buffer.from(await r.arrayBuffer()));
      this.rtCache.set(key, { at: Date.now(), data });
      return data;
    } catch { return c?.data || null; }
  }
}
