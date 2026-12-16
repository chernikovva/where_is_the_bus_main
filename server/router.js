// ТЪРСЕНЕ НА МАРШРУТ ОТ ВСЯКА ТОЧКА ДО ВСЯКА ТОЧКА В БЪЛГАРИЯ
//
// Граф с върхове:
//   P(линия, спирка)  физическата спирка
//   R(линия, спирка)  "в превозното средство" на тази линия, на тази спирка
//   S(гара), T(гара)  жп гара и "във влака"
// Ребра:
//   P -> R  качване (цена: средно чакане)       R -> R+1  возене       R -> P  слизане
//   P <-> P пеша между спирки до 350 м           S <-> P  пеша от гара до спирка до 600 м
//   S -> T  качване на влак, T <-> T возене по жп мрежата, T -> S слизане
//   "Без линия": между опорни точки на до 45 км (такси, кола или пеша). Голямо наказание,
//   така че се използва само там, където няма обществен транспорт. Затова маршрут има ВИНАГИ.
// Търсенето е алгоритъм на Дейкстра с двоична пирамида.

import { toXY, toLonLat } from "./geo.js";

const WALK_SPEED = 1.2;           // м/с
const WALK_MAX = 350, STATION_WALK = 600, ACCESS_WALK = 2000;
const GAP_AS_WALK = 2000;          // до 2 км без линия се ходи пеша, а не с такси
const TRAIN_SPEED = 17;           // м/с, около 60 км/ч средно със спиранията
const GAP_SPEED = 11, GAP_PENALTY = 5400, GAP_MAX = 45000;
// цена за търсенето: участък без линия е много "скъп", за да се избира само ако няма друг начин
// (1 ч „наказание“ + цената на ходене пеша за разстоянието: такси само когато автобус или влак наистина няма)
const gapCost = d => GAP_PENALTY + d / 1.0;
const BOARD = { "градска": 420, "трамвай": 360, "тролейбус": 420, "метро": 240, "извънградска": 1200, "извънградска/друга": 900, "международна": 1800 };
const TRAIN_BOARD = 1500;

class Heap {
  constructor() { this.k = []; this.v = []; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = v[0], last = k.length - 1, lk = k[last], lv = v[last];
    k.pop(); v.pop();
    if (last > 0) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= last) break; if (c + 1 < last && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
  get size() { return this.k.length; }
}

export class Router {
  constructor(routes, rail) {
    this.routes = routes;
    const N = [];             // { type, x, y, lat, lon, name, route, idx, st }
    const adj = [];           // [[to, cost, kind]]
    this.N = N; this.adj = adj;
    const add = n => { N.push(n); adj.push([]); return N.length - 1; };
    const edge = (a, b, c, k) => adj[a].push([b, c, k]);
    this.P = new Map(); this.R = new Map();

    for (const r of routes) {
      const pIds = [], rIds = [];
      r.stops.forEach((s, i) => {
        const [x, y] = toXY(s.lon, s.lat);
        pIds.push(add({ type: "P", x, y, lat: s.lat, lon: s.lon, name: s.name, route: r.id, idx: i }));
        rIds.push(add({ type: "R", route: r.id, idx: i }));
      });
      const board = BOARD[r.kind] || 600;
      for (let i = 0; i < r.stops.length; i++) {
        if (i < r.stops.length - 1) edge(pIds[i], rIds[i], board, "board");
        if (i > 0) edge(rIds[i], pIds[i], 0, "alight");
        if (i < r.stops.length - 1) edge(rIds[i], rIds[i + 1], Math.max(20, r.stops[i + 1].offset - r.stops[i].offset), "ride");
      }
      this.P.set(r.id, pIds);
    }
    // жп
    this.stations = rail.stations.map(s => {
      const [x, y] = toXY(s.lon, s.lat);
      const S = add({ type: "S", x, y, lat: s.lat, lon: s.lon, name: s.n, st: true });
      const T = add({ type: "T", name: s.n });
      // товарни и разпределителни гари: влакът минава, но пътници не се качват
      if (!/товарна|разпр|депо/i.test(s.n)) { edge(S, T, TRAIN_BOARD, "board"); edge(T, S, 0, "alight"); }
      return { S, T, name: s.n, lat: s.lat, lon: s.lon };
    });
    this.seg = new Map();
    for (const g of rail.segments) {
      const a = this.stations[g.a], b = this.stations[g.b];
      const c = g.m / TRAIN_SPEED + 30;
      edge(a.T, b.T, c, "train"); edge(b.T, a.T, c, "train");
      this.seg.set(`${a.T}|${b.T}`, g.g); this.seg.set(`${b.T}|${a.T}`, [...g.g].reverse());
    }
    // мрежа за близки точки
    this.CELL = 600;
    this.grid = new Map();
    N.forEach((n, i) => { if (n.x === undefined) return; const k = this.key(n.x, n.y); if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(i); });
    // пеша
    N.forEach((n, i) => {
      if (n.x === undefined) return;
      const lim = n.type === "S" ? STATION_WALK : WALK_MAX;
      for (const j of this.near(n.x, n.y, lim)) {
        if (j === i) continue;
        const m = N[j];
        if (n.type === "P" && m.type === "P" && n.route === m.route) continue;
        if (n.type === "P" && m.type === "P" || n.type === "S" || m.type === "S") {
          const d = Math.hypot(n.x - m.x, n.y - m.y);
          if (m.type === "S" && n.type === "P" && d > STATION_WALK) continue;
          edge(i, j, d * 1.25 / WALK_SPEED + 30, "walk");
        }
      }
    });
    // опорни точки за "без линия": по една на квадрат от 2 км (гарите винаги са опорни)
    const hubCell = new Map();
    N.forEach((n, i) => {
      if (n.x === undefined) return;
      const k = `${Math.floor(n.x / 2000)}|${Math.floor(n.y / 2000)}`;
      if (n.type === "S" || !hubCell.has(k)) hubCell.set(n.type === "S" ? k + "|s" + i : k, i);
    });
    this.hubs = [...hubCell.values()];
    this.hubGrid = new Map();
    for (const h of this.hubs) { const k = `${Math.floor(N[h].x / 15000)}|${Math.floor(N[h].y / 15000)}`; if (!this.hubGrid.has(k)) this.hubGrid.set(k, []); this.hubGrid.get(k).push(h); }
    // от всяка опорна точка: най-близката в 8 посоки (поне 2,5 км, до 45 км, а ако няма, до 150 км),
    // така че и изолирани места (напр. град само с градски линии) се свързват с останалата мрежа
    for (const h of this.hubs) {
      const a = N[h];
      for (const rad of [GAP_MAX, 150000]) {
        const best = new Array(8).fill(null);
        for (const [j, d] of this.nearHubs(a.x, a.y, rad, 1e9)) {
          if (d < 2500) continue;
          const sec = Math.floor(((Math.atan2(N[j].y - a.y, N[j].x - a.x) + Math.PI) / (2 * Math.PI)) * 8) % 8;
          if (!best[sec] || d < best[sec][1]) best[sec] = [j, d];
        }
        const found = best.filter(Boolean);
        for (const [j, d] of found) { edge(h, j, gapCost(d), "gap"); edge(j, h, gapCost(d), "gap"); }
        if (found.length >= 3) break;
      }
    }
    this.edges = adj.reduce((s, a) => s + a.length, 0);
  }

  key(x, y) { return `${Math.floor(x / this.CELL)}|${Math.floor(y / this.CELL)}`; }
  near(x, y, rad) {
    const out = [], n = Math.ceil(rad / this.CELL), cx = Math.floor(x / this.CELL), cy = Math.floor(y / this.CELL);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const id of this.grid.get(`${cx + i}|${cy + j}`) || []) out.push(id);
    return out;
  }
  nearHubs(x, y, rad, k) {
    const out = [], n = Math.ceil(rad / 15000), cx = Math.floor(x / 15000), cy = Math.floor(y / 15000);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const h of this.hubGrid.get(`${cx + i}|${cy + j}`) || []) {
      const d = Math.hypot(this.N[h].x - x, this.N[h].y - y);
      if (d <= rad) out.push([h, d]);
    }
    return out.sort((a, b) => a[1] - b[1]).slice(0, k);
  }

  // ---------- търсене ----------
  // prefs: walk = тежест на ходенето (1 нормално, 2.5 „по-малко ходене“), board = добавка за всяко качване
  // (големи стойности = „без прекачване“), noTrain = без влак
  plan(from, to, { avoid = new Set(), walk: walkW = 1, board: boardExtra = 0, noTrain = false } = {}) {
    const N = this.N, adj = this.adj;
    const [fx, fy] = toXY(from.lon, from.lat), [tx, ty] = toXY(to.lon, to.lat);
    const direct = Math.hypot(fx - tx, fy - ty);
    // крайни ребра: пеша до близки спирки, а ако няма такива, "без линия" до опорни точки
    const ends = (x, y) => {
      const res = [];
      for (const i of this.near(x, y, ACCESS_WALK)) { const n = N[i]; if (n.x === undefined) continue; const d = Math.hypot(n.x - x, n.y - y); if (d <= ACCESS_WALK) res.push([i, d * 1.25 / WALK_SPEED * walkW, "walk", d]); }
      if (res.length < 3) for (const [h, d] of this.nearHubs(x, y, 80000, 6)) res.push([h, gapCost(d), "gap", d]);
      return res;
    };
    const startE = ends(fx, fy), endE = ends(tx, ty);
    const endCost = new Map();
    for (const [i, c, k, d] of endE) { const cur = endCost.get(i); if (!cur || c < cur[0]) endCost.set(i, [c, k, d]); }

    const dist = new Float64Array(N.length).fill(Infinity), prev = new Int32Array(N.length).fill(-1), prevK = new Array(N.length);
    const h = new Heap();
    for (const [i, c, k] of startE) if (c < dist[i]) { dist[i] = c; prevK[i] = k; h.push(c, i); }
    let best = direct < 2500 ? { cost: direct * 1.25 / WALK_SPEED * walkW, node: -1, k: "walk" } : { cost: gapCost(direct) * 1.5, node: -1, k: "gap" };
    while (h.size) {
      const c = h.k[0]; const u = h.pop();
      if (c > dist[u]) continue;
      if (c >= best.cost) break;
      const e = endCost.get(u);
      if (e && c + e[0] < best.cost && N[u].type !== "R" && N[u].type !== "T") best = { cost: c + e[0], node: u, k: e[1], d: e[2] };
      for (const [v, w, k] of adj[u]) {
        let ww = w;
        if (k === "board") {
          if (N[u].type === "P" && avoid.has(N[u].route)) continue;
          if (noTrain && N[u].type === "S") continue;
          ww += boardExtra;
        } else if (k === "walk") ww *= walkW;
        const nc = c + ww;
        if (nc < dist[v]) { dist[v] = nc; prev[v] = u; prevK[v] = k; h.push(nc, v); }
      }
    }
    // възстановяване на пътя
    const path = [];
    for (let u = best.node; u !== -1; u = prev[u]) path.push(u);
    path.reverse();
    return this.legs(path, prevK, from, to, best, dist);
  }

  legs(path, prevK, from, to, best, dist) {
    const N = this.N, legs = [];
    const pt = n => ({ lat: n.lat, lon: n.lon, name: n.name });
    const push = l => {
      const last = legs[legs.length - 1];
      if (last && last.type === l.type && (l.type === "walk" || l.type === "gap")) { last.to = l.to; last.m += l.m; last.geom.push(...l.geom.slice(1)); return; }
      legs.push(l);
    };
    const fromP = { lat: from.lat, lon: from.lon, name: from.label || "Начало" }, toP = { lat: to.lat, lon: to.lon, name: to.label || "Цел" };
    if (!path.length) {
      push({ type: best.k, from: fromP, to: toP, m: Math.round(Math.hypot(...[toXY(from.lon, from.lat), toXY(to.lon, to.lat)].reduce((a, b) => [a[0] - b[0], a[1] - b[1]]))), geom: [[from.lon, from.lat], [to.lon, to.lat]] });
      return this.finish(legs, best.cost);
    }
    const first = N[path[0]];
    const k0 = prevK[path[0]];
    const d0 = Math.hypot(...[toXY(from.lon, from.lat), [first.x, first.y]].reduce((a, b) => [a[0] - b[0], a[1] - b[1]]));
    if (d0 > 15) push({ type: k0 === "gap" ? "gap" : "walk", from: fromP, to: pt(first), m: Math.round(d0), geom: [[from.lon, from.lat], [first.lon, first.lat]] });
    let i = 0;
    while (i < path.length - 1) {
      const u = path[i], v = path[i + 1], k = prevK[v], nu = N[u], nv = N[v];
      if (k === "walk" || k === "gap") {
        push({ type: k, from: pt(nu), to: pt(nv), m: Math.round(Math.hypot(nu.x - nv.x, nu.y - nv.y)), geom: [[nu.lon, nu.lat], [nv.lon, nv.lat]] });
        i++; continue;
      }
      if (k === "board" && nv.type === "R") {
        let j = i + 1;
        while (j + 1 < path.length && prevK[path[j + 1]] === "ride") j++;
        const r = this.routes.find(x => x.id === nv.route);
        const a = nv.idx, b = N[path[j]].idx;
        legs.push({ type: "ride", route: r.id, name: r.name, ref: r.ref, kind: r.kind, network: r.network,
          board: { idx: a, ...pt(N[this.P.get(r.id)[a]]) }, alight: { idx: b, ...pt(N[this.P.get(r.id)[b]]) },
          stops: b - a, km: +((r.stops[b].along - r.stops[a].along) / 1000).toFixed(1), mins: Math.round((r.stops[b].offset - r.stops[a].offset) / 60),
          geom: sliceGeom(r, a, b), stopList: r.stops.slice(a, b + 1).map(s => s.name) });
        i = j + 1; // след слизане сме на P
        continue;
      }
      if (k === "board" && nv.type === "T") {
        let j = i + 1; const geom = []; const names = [nu.name]; let m = 0;
        while (j + 1 < path.length && prevK[path[j + 1]] === "train") {
          const g = this.seg.get(`${path[j]}|${path[j + 1]}`) || [];
          geom.push(...(geom.length ? g.slice(1) : g)); names.push(N[path[j + 1]].name);
          for (let q = 1; q < g.length; q++) m += Math.hypot((g[q][0] - g[q - 1][0]) * 81800, (g[q][1] - g[q - 1][1]) * 110540);
          j++;
        }
        const st = this.stations.find(s => s.T === path[j]);
        legs.push({ type: "train", name: `Влак ${nu.name} – ${st.name}`, board: pt(nu), alight: { lat: st.lat, lon: st.lon, name: st.name },
          stops: names.length - 1, km: +(m / 1000).toFixed(1), mins: Math.round(m / TRAIN_SPEED / 60), geom, stopList: names });
        i = j + 1; continue;
      }
      i++;
    }
    const last = N[path[path.length - 1]];
    const dl = best.d ?? 0;
    if (dl > 15) push({ type: best.k, from: pt(last), to: toP, m: Math.round(dl), geom: [[last.lon, last.lat], [to.lon, to.lat]] });
    return this.finish(legs, best.cost);
  }

  finish(legs, cost) {
    // кратък участък „без линия“ (до 2 км) е пеша; съседните пешеходни части се сливат
    for (const l of legs) if (l.type === "gap" && l.m <= GAP_AS_WALK) l.type = "walk";
    for (let i = legs.length - 1; i > 0; i--) if (legs[i].type === "walk" && legs[i - 1].type === "walk") {
      const a = legs[i - 1], b = legs[i]; a.to = b.to; a.m += b.m; a.geom.push(...b.geom.slice(1)); legs.splice(i, 1);
    }
    // пешеходни части под 15 м (същата спирка) не се показват
    for (let i = legs.length - 1; i >= 0 && legs.length > 1; i--) if (legs[i].type === "walk" && (legs[i].m || 0) < 15) legs.splice(i, 1);
    for (const l of legs) {
      if (l.type === "walk") l.mins = Math.max(1, Math.round(l.m * 1.25 / WALK_SPEED / 60));
      if (l.type === "gap") l.mins = Math.round(l.m * 1.3 / GAP_SPEED / 60);
    }
    const transit = legs.filter(l => l.type === "ride" || l.type === "train");
    // показваното време: возене + пеша + без линия + средно чакане (5 мин за градски, 15 за извънградски, 20 за влак)
    const wait = transit.reduce((s, l) => s + (l.type === "train" ? 20 : /градска|трамвай|тролейбус|метро/.test(l.kind) ? 5 : 15), 0);
    return { legs, transfers: Math.max(0, transit.length - 1), mins: legs.reduce((s, l) => s + l.mins, 0) + wait, cost,
      gapKm: +(legs.filter(l => l.type === "gap").reduce((s, l) => s + l.m, 0) / 1000).toFixed(1) };
  }

  // няколко различни варианта: след всеки намерен, линиите му се избягват
  options(from, to, n = 3, prefs = {}) {
    const out = [], avoid = new Set(), seen = new Set();
    let noTrain = !!prefs.noTrain;
    for (let k = 0; k < n + 2 && out.length < n; k++) {
      const o = this.plan(from, to, { ...prefs, avoid, noTrain });
      const rides = o.legs.filter(l => l.type === "ride");
      // след вариант с влак търсим и без влак, за да излязат и автобусите
      const hadTrain = o.legs.some(l => l.type === "train");
      const key = o.legs.filter(l => l.type === "ride" || l.type === "train").map(l => l.ref || l.name).join(">");
      if (!seen.has(key)) { seen.add(key); out.push(o); }
      if (hadTrain && !noTrain) { noTrain = true; for (const r of rides) avoid.add(r.route); continue; }
      if (!rides.length) break;
      for (const r of rides) avoid.add(r.route);
    }
    return out.sort((a, b) => a.cost - b.cost).map(({ cost, ...o }) => o);
  }
}

function sliceGeom(r, a, b) {
  const A = r.stops[a].along, B = r.stops[b].along, out = [[r.stops[a].lon, r.stops[a].lat]];
  for (let i = 0; i < r.pts.length; i++) if (r.cum[i] > A && r.cum[i] < B) { const [lon, lat] = toLonLat(...r.pts[i]); out.push([+lon.toFixed(5), +lat.toFixed(5)]); }
  out.push([r.stops[b].lon, r.stops[b].lat]);
  return out;
}
