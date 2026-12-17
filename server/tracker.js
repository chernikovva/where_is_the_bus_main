// АЛГОРИТЪМЪТ: от анонимни точки на телефони до автобуси на картата.
//
// 1. Точка от телефон се свързва с линия: или пътникът е избрал линията в приложението,
//    или системата намира линията сама (пътят, до който телефонът е най-близо и по който се движи).
// 2. За всеки телефон се изчислява разстоянието по линията и скоростта (най-малки квадрати).
// 3. Телефоните по една линия се групират в "превозни средства" по близост и сходна скорост.
//    Телефон влиза в група след 3 поредни съвпадения и излиза след 3 несъвпадения.
//    Две групи на едно място с еднаква скорост се обединяват.
// 4. Група, която спира на спирките, е автобус. Група, която подминава спирки, е лека кола.
// 5. Автобусът се свързва с курс от разписанието и се изчислява закъснението.
// 6. Прогнозата за всяка следваща спирка използва разписанието и текущото темпо на автобуса.
// 7. Поверителност: анонимни идентификатори, точките се изтриват след края на курса.
//
// Версия 2 (по-устойчива на истински GPS):
//  а) Филтър на точките: отхвърля точки с лоша точност (над 100 м), повторени или стари точки
//     и „скокове“, които биха означавали над 160 км/ч.
//  б) Посока: двете посоки на една линия минават по едни и същи улици. За всяка кандидат-линия
//     се води точкова сметка: отклонение от трасето + наказание, ако телефонът „върви назад“ по нея.
//     Печели линията с най-малка сметка, затова след 2–3 точки се избира правилната посока.
//  в) Кръгови линии: проекцията се търси само напред от последното място на телефона.
//  г) Скорост: устойчива оценка на Тейл–Сен (медиана на наклоните между всички двойки точки
//     в последните 30 секунди), която не се влияе от единична грешна точка, но бързо „усеща“ спиране.
//  д) Увереност (0–100%) за всяка група: колко телефона, колко спирки, колко време заедно.
//  е) Общи отсечки: когато няколко линии минават по една улица, телефонът „се присъединява“
//     към линията, по която наблизо вече има група телефони (стадно правило).

import { toXY, toLonLat, project, projectForward, pointAt, clock } from "./geo.js";

export const PARAMS = {
  maxOffsetM: 70, joinDistM: 160, joinSpeedDiff: 4, confirmHits: 3, dropMisses: 3,
  stopRadiusM: 70, stopSpeed: 1.8, vehicleTimeoutS: 120, lateMin: 5, cell: 5000,
  maxAccM: 100, maxSpeedMS: 45, windowS: 30, maxPings: 5, backPenalty: 1.5, switchMargin: 0.6
};

export class Tracker {
  constructor(lines) {
    this.lines = new Map();
    this.grid = new Map();
    this.devices = new Map();
    this.vehicles = new Map();   // lineId -> [vehicle]
    this.nextVid = 1;
    this.log = [];
    this.reports = [];
    this.stats = new Map();
    this.pointsIn = 0;
    this.pointsDeleted = 0;
    for (const l of lines) this.addLine(l);
  }

  addLine(l) {
    this.lines.set(l.id, l);
    this.vehicles.set(l.id, []);
    this.stats.set(l.id, { trips: 0, late: 0, sumDelay: 0, stopDelay: l.stops.map(() => ({ n: 0, sum: 0 })) });
    const C = PARAMS.cell;
    for (let i = 1; i < l.pts.length; i++) {
      const [ax, ay] = l.pts[i - 1], [bx, by] = l.pts[i];
      const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / (C / 2)) + 1;
      for (let k = 0; k <= steps; k++) {
        const x = ax + (bx - ax) * k / steps, y = ay + (by - ay) * k / steps;
        const key = `${Math.floor(x / C)}|${Math.floor(y / C)}`;
        if (!this.grid.has(key)) this.grid.set(key, new Set());
        this.grid.get(key).add(l.id);
      }
    }
  }

  addLog(t, msg, type = "info", line = null) {
    this.log.unshift({ t, msg, type, line });
    if (this.log.length > 300) this.log.pop();
  }

  // ---------- 1 и 2: приемане на точка ----------
  // връща причината, ако точката е отхвърлена (за тестове и за отговора към телефона)
  ingest(ping) {
    this.pointsIn++;
    if (!Number.isFinite(ping.lat) || !Number.isFinite(ping.lon) || Math.abs(ping.lat) > 90 || Math.abs(ping.lon) > 180) return this.reject("координати");
    if (ping.acc != null && ping.acc > PARAMS.maxAccM) return this.reject("точност");
    const p = toXY(ping.lon, ping.lat);
    let d = this.devices.get(ping.device);
    if (!d) {
      d = { id: ping.device, line: null, pings: [], along: 0, speed: 0, offRoute: false, lastT: 0, vehicle: null, misfit: 0, real: !!ping.real, score: new Map(), lineAlong: new Map() };
      this.devices.set(ping.device, d);
    }
    if (d.lastT && ping.t <= d.lastT) return this.reject("стара точка");
    if (d.xy && d.lastT) {
      const v = Math.hypot(p[0] - d.xy[0], p[1] - d.xy[1]) / (ping.t - d.lastT);
      if (v > PARAMS.maxSpeedMS) return this.reject("скок");
    }
    d.lastT = ping.t;
    d.xy = p;
    // кандидат-линии
    let cands;
    if (ping.line && this.lines.has(ping.line)) cands = [ping.line];
    else {
      const C = PARAMS.cell;
      cands = [...(this.grid.get(`${Math.floor(p[0] / C)}|${Math.floor(p[1] / C)}`) || [])];
    }
    const seen = new Map();
    for (const lid of cands) {
      const l = this.lines.get(lid);
      if (p[0] < l.bbox[0] || p[0] > l.bbox[2] || p[1] < l.bbox[1] || p[1] > l.bbox[3]) continue;
      const last = d.lineAlong.get(lid);
      // само напред от последното място (кръгови линии), с малък толеранс за грешка на GPS
      let pr = last != null ? projectForward(l.pts, l.cum, p, Math.max(0, last - 120)) : project(l.pts, l.cum, p);
      // „назад“ по линията, но същото място се среща и по-напред (кръгова линия, връщане по същата улица):
      // тогава телефонът всъщност е на по-късната част от трасето
      if (last != null && pr.along < last - 30) {
        const ahead = projectForward(l.pts, l.cum, p, last + 10);
        if (ahead.offset < 45) pr = ahead;
      }
      if (pr.offset > PARAMS.maxOffsetM) continue;
      const back = last != null && pr.along < last - 30 ? PARAMS.backPenalty : 0;
      const sc = 0.6 * (d.score.get(lid) ?? 0.5) + pr.offset / PARAMS.maxOffsetM + back;
      // общи отсечки: няколко линии минават по една улица. Ако по някоя от тях наблизо вече има група
      // телефони, които се движат заедно, телефонът най-вероятно е в същото превозно средство.
      let herd = 0;
      if (!ping.line) for (const v of this.vehicles.get(lid) || []) {
        if (v.arrived || v.kind === "notbus" || Math.abs(v.along - pr.along) > PARAMS.joinDistM) continue;
        const others = [...v.members.keys()].filter(id => id !== d.id).length;
        herd = Math.max(herd, 0.4 * Math.min(others, 4));
      }
      seen.set(lid, { pr, sc, rank: sc - herd });
    }
    // сметките на линиите, които вече не са наблизо, се забравят
    for (const lid of [...d.score.keys()]) if (!seen.has(lid)) { d.score.delete(lid); d.lineAlong.delete(lid); }
    for (const [lid, x] of seen) { d.score.set(lid, x.sc); d.lineAlong.set(lid, x.pr.along); }
    if (!seen.size) {
      if (!d.offRoute && d.line) this.addLog(ping.t, `Телефон ${d.id} е далеч от линията. Точките му се игнорират.`, "warn", d.line);
      d.offRoute = true; d.pings = [];
      return "извън линия";
    }
    d.offRoute = false;
    let bestId = null;
    for (const [lid, x] of seen) if (!bestId || x.rank < seen.get(bestId).rank || (x.rank === seen.get(bestId).rank && lid < bestId)) bestId = lid;
    // остава на текущата линия, ако не е явно по-лоша (общите отсечки иначе объркват)
    if (d.line && seen.has(d.line) && seen.get(d.line).rank <= seen.get(bestId).rank + PARAMS.switchMargin) bestId = d.line;
    if (bestId !== d.line) {
      d.line = bestId; d.pings = [];
      if (d.vehicle) { d.vehicle.members.delete(d.id); d.vehicle = null; }
    }
    const pr = seen.get(bestId).pr;
    d.pings.push({ t: ping.t, along: pr.along });
    d.pings = d.pings.filter(x => ping.t - x.t <= PARAMS.windowS).slice(-PARAMS.maxPings);
    d.along = pr.along;
    d.speed = theilSen(d.pings);
    return null;
  }
  reject(why) { this.rejected = (this.rejected || 0) + 1; return why; }

  // увереност, че групата е истински автобус (0–100)
  confidence(v, t) {
    if (v.kind === "notbus") return 5;
    const conf = [...v.members.values()].filter(m => m.confirmed).length;
    const mins = Math.max(0, (t - v.createdT) / 60);
    const x = 0.9 * conf + 0.6 * v.stopsServed.size + 0.15 * Math.min(mins, 20) - 0.5 * v.skipped.size;
    // докато не е потвърдено, че спира на спирките, увереността е най-много 60%
    return Math.max(5, Math.min(v.kind === "bus" ? 99 : 60, Math.round(100 * (1 - Math.exp(-x / 2.2)))));
  }

  // ---------- 3, 4, 5: групиране ----------
  update(t, only = null) {
    const byLine = new Map();
    for (const d of this.devices.values()) {
      if (d.offRoute || !d.line || t - d.lastT > 25 || d.pings.length < 2) continue;
      if (!byLine.has(d.line)) byLine.set(d.line, []);
      byLine.get(d.line).push(d);
    }
    for (const [lid, list] of this.vehicles) {
      if (only && !only.has(lid)) continue;
      const devs = byLine.get(lid) || [];
      if (!devs.length && !list.length) continue;
      this.updateLine(lid, devs, t);
    }
    if (!only) for (const [id, d] of this.devices) {
      if (t - d.lastT > 300) { this.pointsDeleted += d.pings.length; this.devices.delete(id); }
    }
  }

  updateLine(lid, devs, t) {
    const l = this.lines.get(lid);
    let vs = this.vehicles.get(lid);
    for (const v of vs) v.predAlong = v.along + Math.max(0, v.speed) * (t - v.updatedT);
    for (const d of devs) {
      const near = v => Math.min(Math.abs(d.along - v.along), Math.abs(d.along - v.predAlong)) < PARAMS.joinDistM;
      let best = null;
      if (d.vehicle && vs.includes(d.vehicle) && near(d.vehicle)) best = d.vehicle;
      if (!best) {
        let bs = Infinity;
        for (const v of vs) {
          if (v.arrived) continue;
          const dd = Math.min(Math.abs(d.along - v.along), Math.abs(d.along - v.predAlong));
          const ds = Math.abs(d.speed - v.speed);
          const sc = dd / PARAMS.joinDistM + ds / PARAMS.joinSpeedDiff;
          if (dd < PARAMS.joinDistM && (ds < PARAMS.joinSpeedDiff || d.pings.length < 3) && sc < bs) { bs = sc; best = v; }
        }
      }
      if (!best) { best = this.newVehicle(l, d, t); vs = this.vehicles.get(lid); }
      let m;
      if (d.vehicle && d.vehicle !== best && d.vehicle.members.has(d.id)) { m = d.vehicle.members.get(d.id); d.vehicle.members.delete(d.id); }
      else m = best.members.get(d.id) || { hits: 0, misses: 0, confirmed: false };
      m.hits++; m.misses = 0;
      if (!m.confirmed && m.hits >= PARAMS.confirmHits) m.confirmed = true;
      best.members.set(d.id, m);
      best.seen.add(d.id);
      d.vehicle = best;
    }
    for (const v of vs) {
      for (const [id, m] of v.members) {
        if (v.seen.has(id)) continue;
        if (++m.misses >= PARAMS.dropMisses) {
          v.members.delete(id);
          const dev = this.devices.get(id);
          if (dev && dev.vehicle === v) dev.vehicle = null;
          if (m.confirmed && !v.arrived) this.addLog(t, `Телефон ${id} се отдели от група #${v.id} (${l.name}). Вероятно е слязъл.`, "warn", lid);
        }
      }
      v.seen = new Set();
      this.recompute(l, v, t);
    }
    this.merge(l, t);
    this.vehicles.set(lid, this.vehicles.get(lid).filter(v => {
      const alive = v.members.size > 0 || t - v.updatedT < PARAMS.vehicleTimeoutS;
      if (!alive) this.deleteTripData(v);
      return alive;
    }));
  }

  newVehicle(l, d, t) {
    const v = { id: this.nextVid++, line: l.id, members: new Map(), seen: new Set(), along: d.along, speed: d.speed, predAlong: d.along,
      updatedT: t, createdT: t, stopsServed: new Set(), stopTimes: {}, skipped: new Set(), stoppedSince: null, kind: "candidate",
      maxSpeed: 0, pace: 1, trip: null, delay: null, arrived: false };
    this.vehicles.get(l.id).push(v);
    return v;
  }

  merge(l, t) {
    const vs = this.vehicles.get(l.id).sort((a, b) => a.id - b.id);
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
      const a = vs[i], b = vs[j];
      if (a.merged || b.merged || a.arrived || b.arrived) continue;
      if (Math.abs(a.along - b.along) < PARAMS.joinDistM * 0.6 && Math.abs(a.speed - b.speed) < PARAMS.joinSpeedDiff && a.members.size && b.members.size) {
        for (const [id, m] of b.members) {
          const o = a.members.get(id);
          a.members.set(id, o ? { hits: Math.max(o.hits, m.hits), misses: 0, confirmed: o.confirmed || m.confirmed } : m);
          const dev = this.devices.get(id); if (dev) dev.vehicle = a;
        }
        for (const s of b.stopsServed) if (!a.stopsServed.has(s)) { a.stopsServed.add(s); a.stopTimes[s] = b.stopTimes[s]; }
        for (const s of b.skipped) a.skipped.add(s);
        if (b.kind === "bus") a.kind = "bus";
        if (a.trip == null) a.trip = b.trip;
        b.members.clear(); b.merged = true;
      }
    }
    this.vehicles.set(l.id, vs.filter(v => !v.merged));
  }

  recompute(l, v, t) {
    if (v.arrived) return;
    const ds = [...v.members.keys()].map(id => this.devices.get(id)).filter(d => d && t - d.lastT < 25 && !d.offRoute && d.line === l.id);
    if (!ds.length) return;
    const med = arr => { arr.sort((a, b) => a - b); const k = arr.length >> 1; return arr.length % 2 ? arr[k] : (arr[k - 1] + arr[k]) / 2; };
    const prev = v.along;
    v.along = med(ds.map(d => d.along));
    v.speed = med(ds.map(d => d.speed));
    v.updatedT = t;
    v.maxSpeed = Math.max(v.maxSpeed, v.speed);
    const near = l.stops.findIndex(s => Math.abs(s.along - v.along) < PARAMS.stopRadiusM);
    if (near >= 0 && Math.abs(v.speed) < PARAMS.stopSpeed) {
      if (v.stoppedSince === null) v.stoppedSince = t;
      if (t - v.stoppedSince >= 10 && !v.stopsServed.has(near)) {
        v.stopsServed.add(near); v.stopTimes[near] = t; v.skipped.delete(near);
        if (this.onServe) try { this.onServe(l, v, near, t, [...v.members.keys()].some(id => this.devices.get(id)?.real)); } catch { /* */ }
        this.updatePace(l, v);
        if (near === l.stops.length - 1 && v.kind === "bus") this.onArrived(l, v, t);
      }
    } else v.stoppedSince = null;
    l.stops.forEach((s, i) => {
      if (prev < s.along + PARAMS.stopRadiusM && v.along >= s.along + PARAMS.stopRadiusM && !v.stopsServed.has(i) && t - v.createdT > 20) v.skipped.add(i);
    });
    const conf = [...v.members.values()].filter(m => m.confirmed).length;
    const old = v.kind;
    if ((v.stopsServed.size >= 2 && conf >= 1) || (v.stopsServed.size >= 1 && conf >= 2 && v.skipped.size === 0)) v.kind = "bus";
    else if (v.skipped.size >= 2 && v.stopsServed.size === 0) v.kind = "notbus";
    if (old !== v.kind) {
      if (v.kind === "bus") this.addLog(t, `${l.name}: открит автобус (група #${v.id}, ${conf} тел.), спира на спирките.`, "ok", l.id);
      if (v.kind === "notbus") this.addLog(t, `${l.name}: група #${v.id} подмина ${v.skipped.size} спирки без да спре. Не е автобус.`, "warn", l.id);
    }
    if (v.kind === "bus") this.matchTrip(l, v, t);
  }

  // разписание: кога курс, тръгнал в dep, трябва да е в дадена точка по линията
  schedAt(l, dep, along) {
    const st = l.stops;
    for (let i = 1; i < st.length; i++) {
      if (along <= st[i].along) {
        const f = (along - st[i - 1].along) / Math.max(1, st[i].along - st[i - 1].along);
        return dep + st[i - 1].offset + f * (st[i].offset - st[i - 1].offset);
      }
    }
    return dep + st[st.length - 1].offset;
  }

  // 5: към кой курс от разписанието принадлежи автобусът
  matchTrip(l, v, t) {
    const taken = new Set(this.vehicles.get(l.id).filter(x => x !== v && x.trip != null && !x.arrived).map(x => x.trip));
    let best = null;
    l.departures.forEach((dep, i) => {
      if (taken.has(i)) return;
      const delay = t - this.schedAt(l, dep, v.along);
      if (delay < -6 * 60 || delay > 120 * 60) return;
      if (!best || Math.abs(delay) < Math.abs(best.delay)) best = { i, delay };
    });
    if (best) {
      if (v.trip !== best.i && v.trip != null && Math.abs(v.delay) < Math.abs(best.delay) + 300) return;
      v.trip = best.i;
      v.delay = best.delay;
    }
  }

  updatePace(l, v) {
    const served = [...v.stopsServed].sort((a, b) => a - b);
    const ratios = [];
    for (let k = 1; k < served.length; k++) {
      const a = served[k - 1], b = served[k];
      if (b !== a + 1) continue;
      const exp = l.stops[b].offset - l.stops[a].offset;
      if (exp > 30) ratios.push((v.stopTimes[b] - v.stopTimes[a]) / exp);
    }
    if (ratios.length) {
      let w = 0, s = 0;
      ratios.forEach((r, i) => { w += i + 1; s += (i + 1) * r; });
      v.pace = Math.min(3, Math.max(0.6, s / w));
    }
  }

  // 6: прогноза за пристигане на всяка следваща спирка (секунди от полунощ)
  predict(l, v, t) {
    const along = v.arrived ? v.along : v.along + Math.max(0, v.speed) * (t - v.updatedT);
    let pace = v.pace || 1;
    const served = [...v.stopsServed];
    if (served.length) {
      const last = Math.max(...served);
      if (last < l.stops.length - 1) {
        const segLen = l.stops[last + 1].along - l.stops[last].along;
        const frac = Math.min(1, Math.max(0.12, (along - l.stops[last].along) / Math.max(1, segLen)));
        const exp = (l.stops[last + 1].offset - l.stops[last].offset) * frac;
        const el = t - v.stopTimes[last];
        if (el > 60 && exp > 0) pace = 0.4 * pace + 0.6 * Math.min(3, Math.max(0.6, el / exp));
      }
    }
    const res = [];
    let acc = t, ahead = 0;
    for (let i = 0; i < l.stops.length; i++) {
      const s = l.stops[i];
      if (v.stopsServed.has(i)) { res.push({ idx: i, eta: v.stopTimes[i], passed: true }); continue; }
      if (s.along < along - PARAMS.stopRadiusM || i === 0) { res.push({ idx: i, eta: null, passed: true }); continue; }
      const prev = l.stops[i - 1];
      const segLen = Math.max(1, s.along - prev.along);
      const rem = Math.min(1, Math.max(0, (s.along - Math.max(along, prev.along)) / segLen));
      const segPace = 1 + (pace - 1) * Math.pow(0.65, ahead++);
      acc += rem * (s.offset - prev.offset) * segPace;
      res.push({ idx: i, eta: acc, passed: false });
    }
    return res;
  }

  onArrived(l, v, t) {
    v.arrived = true;
    const dep = v.trip != null ? l.departures[v.trip] : null;
    // точките се трият при пристигане винаги, дори когато курсът няма разписание
    if (dep == null) { this.addLog(t, `${l.name}: автобусът (група #${v.id}) стигна последната спирка. Точките са изтрити.`, "ok", l.id); return this.deleteTripData(v); }
    const sched = dep + l.stops[l.stops.length - 1].offset;
    const delayMin = Math.round((t - sched) / 60);
    const st = this.stats.get(l.id);
    st.trips++; st.sumDelay += delayMin; if (delayMin > PARAMS.lateMin) st.late++;
    for (const [i, ts] of Object.entries(v.stopTimes)) {
      const sd = st.stopDelay[i]; if (!sd) continue;
      sd.n++; sd.sum += (ts - (dep + l.stops[i].offset)) / 60;
    }
    const conf = [...v.members.values()].filter(m => m.confirmed).length;
    const code = certCode(l.id, dep, t);
    this.reports.unshift({ code, line: l.id, lineName: l.name, dep: clock(dep), scheduled: clock(sched), actual: clock(t), delayMin,
      phones: Math.max(conf, v.maxConf || 0), late: delayMin > PARAMS.lateMin, stops: Object.keys(v.stopTimes).length });
    if (this.reports.length > 500) this.reports.pop();
    this.addLog(t, `${l.name} (курс ${clock(dep)}) пристигна в ${clock(t)}. Закъснение ${delayMin} мин.${delayMin > PARAMS.lateMin ? " Издадено е удостоверение " + code + "." : ""}`, delayMin > PARAMS.lateMin ? "warn" : "ok", l.id);
    this.deleteTripData(v);
  }

  deleteTripData(v) {
    for (const id of v.members.keys()) {
      const d = this.devices.get(id);
      if (d) { this.pointsDeleted += d.pings.length; d.pings = []; }
    }
  }

  // ---------- изгледи ----------
  snapshot(t) {
    const out = [];
    for (const [lid, vs] of this.vehicles) {
      const l = this.lines.get(lid);
      for (const v of vs) {
        if (!v.members.size && !v.arrived) continue;
        if (v.arrived && t - v.updatedT > 90) continue;
        const along = v.arrived ? v.along : Math.min(l.total, v.along + Math.max(0, v.speed) * (t - v.updatedT));
        const [x, y] = pointAt(l.pts, l.cum, along);
        const [lon, lat] = toLonLat(x, y);
        const conf = [...v.members.values()].filter(m => m.confirmed).length;
        v.maxConf = Math.max(v.maxConf || 0, conf);
        let next = null;
        if (v.kind === "bus" && !v.arrived) {
          const p = this.predict(l, v, t).find(r => !r.passed);
          if (p) next = { name: l.stops[p.idx].name, eta: clock(p.eta), mins: Math.max(0, Math.round((p.eta - t) / 60)) };
        }
        out.push({ id: v.id, line: lid, lat: +lat.toFixed(5), lon: +lon.toFixed(5), kind: v.kind, phones: conf, total: v.members.size, confidence: this.confidence(v, t), real: [...v.members.keys()].some(id => this.devices.get(id)?.real),
          delay: v.delay == null ? null : Math.round(v.delay / 60), dep: v.trip != null ? clock(l.departures[v.trip]) : null,
          next, arrived: v.arrived, speed: Math.round(Math.max(0, v.speed) * 3.6) });
      }
    }
    return out;
  }

  // Табло за спирка (населено място): всички курсове, които минават оттук
  board(stopId, t) {
    const out = [];
    for (const l of this.lines.values()) {
      const idx = l.stops.findIndex(s => s.id === stopId);
      if (idx < 0 || idx === l.stops.length - 1) continue;
      const vs = this.vehicles.get(l.id);
      l.departures.forEach((dep, i) => {
        const sched = dep + l.stops[idx].offset;
        const v = vs.find(x => x.trip === i && x.kind === "bus");
        let item = { line: l.id, lineName: l.name, to: l.stops[l.stops.length - 1].name, dep: clock(dep), sched: clock(sched), schedT: sched };
        if (v) {
          const p = this.predict(l, v, t)[idx];
          const conf = [...v.members.values()].filter(m => m.confirmed).length;
          if (p.passed) { if (p.eta && t - p.eta < 15 * 60) out.push({ ...item, status: "passed", time: clock(p.eta), sortT: p.eta, phones: conf }); return; }
          out.push({ ...item, status: "live", time: clock(p.eta), mins: Math.max(0, Math.round((p.eta - t) / 60)), delay: Math.round((p.eta - sched) / 60), phones: conf, sortT: p.eta, vehicle: v.id });
          return;
        }
        if (sched < t - 20 * 60) return;
        if (t > dep + 12 * 60 && sched > t - 20 * 60) out.push({ ...item, status: "nosignal", sortT: sched });
        else if (sched >= t - 5 * 60 && sched < t + 6 * 3600) out.push({ ...item, status: "scheduled", time: clock(sched), mins: Math.round((sched - t) / 60), sortT: sched });
      });
    }
    return out.sort((a, b) => a.sortT - b.sortT).slice(0, 25);
  }

  // Автобусите по линия, които още не са минали дадена спирка, и кога ще стигнат до нея
  arrivals(lid, stopIdx, t) {
    const l = this.lines.get(lid);
    if (!l) return [];
    const stop = l.stops[stopIdx];
    const out = [];
    for (const v of this.vehicles.get(lid)) {
      if (v.kind !== "bus" || v.arrived || !v.members.size) continue;
      if (v.along > stop.along + PARAMS.stopRadiusM || v.stopsServed.has(stopIdx)) continue;
      const p = this.predict(l, v, t)[stopIdx];
      if (!p || p.passed || !p.eta) continue;
      const conf = [...v.members.values()].filter(m => m.confirmed).length;
      const stopsAway = l.stops.filter(s => s.along > v.along + PARAMS.stopRadiusM && s.idx < stopIdx).length;
      out.push({ vehicle: v.id, mins: Math.max(0, Math.round((p.eta - t) / 60)), eta: clock(p.eta), phones: conf, stopsAway, confidence: this.confidence(v, t), real: [...v.members.keys()].some(id => this.devices.get(id)?.real),
        km: +((stop.along - v.along) / 1000).toFixed(1) });
    }
    return out.sort((a, b) => a.mins - b.mins);
  }

  lineDetail(lid, t) {
    const l = this.lines.get(lid);
    if (!l) return null;
    const vs = this.vehicles.get(lid).filter(v => v.kind === "bus" && (!v.arrived || t - v.updatedT < 90));
    const buses = vs.map(v => ({ id: v.id, dep: v.trip != null ? clock(l.departures[v.trip]) : "?", frac: Math.min(1, v.along / l.total),
      delay: v.delay == null ? null : Math.round(v.delay / 60), phones: [...v.members.values()].filter(m => m.confirmed).length,
      etas: this.predict(l, v, t).map(p => p.eta ? clock(p.eta) : null) }));
    const st = this.stats.get(lid);
    return { id: l.id, name: l.name, kind: l.kind, oblast: l.oblast, len: l.total, minutes: l.minutes, departures: l.departures.map(clock),
      stops: l.stops.map((s, i) => ({ name: s.name, frac: s.along / l.total, offsetMin: Math.round(s.offset / 60), avgDelay: st.stopDelay[i].n ? +(st.stopDelay[i].sum / st.stopDelay[i].n).toFixed(1) : null })),
      buses, today: { trips: st.trips, late: st.late, avgDelay: st.trips ? +(st.sumDelay / st.trips).toFixed(1) : null } };
  }
}

// Тейл–Сен: медиана на наклоните между всички двойки точки (устойчиво на единични грешки)
export function theilSen(p) {
  if (p.length < 2) return 0;
  if (p.length === 2) return slope(p);
  const k = [];
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j].t > p[i].t) k.push((p[j].along - p[i].along) / (p[j].t - p[i].t));
  if (!k.length) return 0;
  k.sort((a, b) => a - b);
  const m = k.length >> 1;
  return k.length % 2 ? k[m] : (k[m - 1] + k[m]) / 2;
}

function slope(p) {
  if (p.length < 2) return 0;
  const n = p.length, mt = p.reduce((s, x) => s + x.t, 0) / n, ma = p.reduce((s, x) => s + x.along, 0) / n;
  let num = 0, den = 0;
  for (const x of p) { num += (x.t - mt) * (x.along - ma); den += (x.t - mt) ** 2; }
  return den ? num / den : 0;
}

// Код за проверка на удостоверение (без лични данни)
export function certCode(lineId, dep, t) {
  let h = 2166136261;
  for (const ch of `${lineId}|${dep}|${Math.floor(t / 86400)}|${new Date().toISOString().slice(0, 10)}`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) { s += A[h % A.length]; h = Math.floor(h / A.length) ^ (h << 7 >>> 0); h >>>= 0; }
  return `КР-${s.slice(0, 3)}-${s.slice(3)}`;
}
