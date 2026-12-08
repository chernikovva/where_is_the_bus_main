// СИМУЛАЦИЯ (само за демото): автобуси и пътници с приложението.
// Симулират се САМО линиите, които някой разглежда в момента. Така сървърът не се натоварва.
// Алгоритъмът не вижда нищо от това. Той получава само анонимни точки, както от истински телефони.

import { pointAt, toLonLat, gaussian, makeRng } from "./geo.js";

export class Simulator {
  constructor(routes, { seed = 11 } = {}) {
    this.routes = new Map(routes.map(r => [r.id, r]));
    this.rng = makeRng(seed);
    this.t = 0;
    this.active = new Map();   // routeId -> { lastWatch, nextSpawn }
    this.trips = [];
    this.phones = new Map();
    this.n = 1;
  }

  newId() { return (this.rng().toString(36).slice(2, 6) + (this.n++).toString(36)).slice(-7); }

  // Някой гледа линията: започваме да я симулираме (ако още не е)
  watch(id, warm = 0) {
    const r = this.routes.get(id);
    if (!r) return false;
    const a = this.active.get(id);
    if (a) { a.lastWatch = this.t; return false; }
    const h = r.nominal.headway;
    this.active.set(id, { lastWatch: this.t, nextSpawn: this.t - warm + Math.min(warm * 0.9, h * (0.05 + this.rng() * 0.3)) });
    // автобуси, които вече са на пътя (разпределени по трасето)
    const travel = r.stops[r.stops.length - 1].offset;
    // поне един автобус е на пътя (след 10-те минути загряване ще е открит)
    for (let back = Math.min(h * this.rng(), travel * (0.3 + 0.5 * this.rng())); back < travel; back += h * (0.8 + this.rng() * 0.4)) {
      const trip = this.newTrip(r);
      const along = Math.max(0, r.total * (1 - back / travel) - 1);
      trip.along = along;
      trip.next = r.stops.findIndex(s => s.along > along);
      if (trip.next < 1) { trip.next = 0; trip.state = "dwell"; trip.dwell = 30; } else { trip.state = "moving"; trip.speed = this.speedFor(r); }
      for (let k = 0; k < 2 + Math.floor(this.rng() * 4); k++) this.addPhone(trip, trip.next < 1 ? 0 : trip.next - 1);
    }
    return true;
  }

  // демо: автобус, който е тръгнал преди спирката на пътника (при редки линии)
  spawnBefore(id, idx) {
    const r = this.routes.get(id);
    if (!r || idx < 1) return;
    // автобусът стои на спирка 1-2 спирки преди пътника и тръгва след малко
    const k = Math.max(0, idx - 1 - Math.floor(this.rng() * 2));
    const trip = this.newTrip(r);
    trip.along = r.stops[k].along; trip.next = k; trip.state = "dwell"; trip.dwell = 45; trip.boarded = true;
    for (let j = 0; j < 3 + Math.floor(this.rng() * 3); j++) this.addPhone(trip, k);
  }

  speedFor(r) { return r.nominal.speed * (1.15 + this.rng() * 0.35) * (this.rng() < 0.15 ? 0.45 : 1); }

  newTrip(r) {
    const trip = { route: r, along: 0, next: 0, state: "dwell", dwell: 40, done: false };
    this.trips.push(trip);
    if (this.rng() < 0.08) trip.car = { along: 0, delay: 120 + this.rng() * 300, hint: this.rng() < 0.5 };
    return trip;
  }

  addPhone(trip, fromIdx) {
    const last = trip.route.stops.length - 1;
    const alight = this.rng() < 0.5 ? last : Math.min(last, fromIdx + 1 + Math.floor(this.rng() * (last - fromIdx)));
    const id = this.newId();
    this.phones.set(id, { id, trip, state: "onboard", alight, forgetful: this.rng() < 0.1, hint: this.rng() < 0.75, nextPing: this.t + this.rng() * 10 });
  }

  atStop(trip, k) {
    const last = trip.route.stops.length - 1;
    for (const p of this.phones.values()) {
      if (p.trip !== trip || p.state !== "onboard" || p.alight !== k) continue;
      if (p.forgetful) { p.state = "walking"; const a = this.rng() * Math.PI * 2; p.dir = [Math.cos(a), Math.sin(a)]; p.walkLeft = 400; p.xy = pointAt(trip.route.pts, trip.route.cum, trip.along); }
      else this.phones.delete(p.id);
    }
    if (k === last) return;
    let n = 0, lambda = k === 0 ? 2.2 : 0.5, u = this.rng(), pr = Math.exp(-lambda), c = pr;
    while (u > c && n < 8) { n++; pr *= lambda / n; c += pr; }
    if (k === 0) n = Math.max(n, 2);
    for (let j = 0; j < n; j++) this.addPhone(trip, k);
  }

  step(dt = 1, only = null) {
    this.t += dt;
    for (const [id, a] of this.active) {
      if (only && id !== only) continue;
      if (this.t - a.lastWatch > 300) { this.stop(id); continue; }
      if (this.t >= a.nextSpawn) { const r = this.routes.get(id); this.newTrip(r); a.nextSpawn = this.t + r.nominal.headway * (0.8 + this.rng() * 0.4); }
    }
    for (const trip of this.trips) {
      if (trip.done || (only && trip.route.id !== only)) continue;
      const r = trip.route, last = r.stops.length - 1;
      if (trip.state === "dwell") {
        if (trip.dwell === 40 && trip.next === 0 && !trip.boarded) { trip.boarded = true; this.atStop(trip, 0); }
        trip.dwell -= dt;
        if (trip.dwell <= 0) {
          if (trip.next >= last) { trip.done = true; trip.doneT = this.t; continue; }
          trip.next++; trip.state = "moving"; trip.speed = this.speedFor(r);
        }
      } else {
        trip.along += trip.speed * dt;
        if (trip.along >= r.stops[trip.next].along) {
          trip.along = r.stops[trip.next].along;
          trip.state = "dwell";
          trip.dwell = trip.next === last ? 60 : r.nominal.dwell * (0.6 + this.rng() * 0.9);
          this.atStop(trip, trip.next);
        }
      }
      if (trip.car) {
        trip.car.delay -= dt;
        if (trip.car.delay <= 0 && !trip.car.done) {
          if (!trip.car.id) { trip.car.id = this.newId(); trip.car.along = Math.max(0, trip.along - 1500); }
          trip.car.along += r.nominal.speed * 2.2 * dt;
          if (trip.car.along >= r.total) trip.car.done = true;
        }
      }
    }
    for (const p of this.phones.values()) {
      if (p.state !== "walking" || (only && p.trip.route.id !== only)) continue;
      p.xy = [p.xy[0] + p.dir[0] * 1.3 * dt, p.xy[1] + p.dir[1] * 1.3 * dt];
      if ((p.walkLeft -= dt) <= 0) this.phones.delete(p.id);
    }
    if (!only && this.t % 30 < dt) {
      this.trips = this.trips.filter(tr => !(tr.done && this.t - tr.doneT > 120));
      for (const p of this.phones.values()) if (p.trip.done && p.state === "onboard") this.phones.delete(p.id);
    }
  }

  stop(id) {
    this.active.delete(id);
    this.trips = this.trips.filter(tr => tr.route.id !== id);
    for (const p of this.phones.values()) if (p.trip.route.id === id) this.phones.delete(p.id);
  }

  pings(only = null) {
    const out = [];
    const noisy = xy => { const [lon, lat] = toLonLat(xy[0] + gaussian(this.rng, 12), xy[1] + gaussian(this.rng, 12)); return { lon, lat }; };
    for (const p of this.phones.values()) {
      if (this.t < p.nextPing || (only && p.trip.route.id !== only)) continue;
      p.nextPing = this.t + 10;
      const r = p.trip.route;
      const xy = p.state === "walking" ? p.xy : pointAt(r.pts, r.cum, p.trip.along);
      out.push({ device: p.id, t: this.t, ...noisy(xy), line: p.hint ? r.id : undefined });
    }
    for (const tr of this.trips) {
      const c = tr.car;
      if (!c?.id || c.done || this.t < (c.nextPing || 0) || (only && tr.route.id !== only)) continue;
      c.nextPing = this.t + 10;
      out.push({ device: c.id, t: this.t, ...noisy(pointAt(tr.route.pts, tr.route.cum, c.along)), line: c.hint ? tr.route.id : undefined });
    }
    return out;
  }

  truth(ids) {
    return this.trips.filter(tr => !tr.done && ids.has(tr.route.id)).map(tr => {
      const [lon, lat] = toLonLat(...pointAt(tr.route.pts, tr.route.cum, tr.along));
      return { line: tr.route.id, lat: +lat.toFixed(5), lon: +lon.toFixed(5) };
    });
  }
}
