// Автоматични тестове (npm test)
import { describe, it, expect } from "vitest";
import { createApp } from "../server/app.js";
import { project, toXY, cumulative } from "../server/geo.js";

const app = createApp({ autoStart: false });
const burgas = { lat: 42.4937, lon: 27.4721, r: 4000 }, pomorie = { lat: 42.5684, lon: 27.6168, r: 2500 };

describe("данни", () => {
  it("всяка линия има източник (OpenStreetMap или официален документ)", () => {
    for (const r of app.routes) expect(r.source, r.name).toMatch(/openstreetmap\.org|ted\.europa\.eu|transportburgas\.bg|burgasbus\.info|centralnaavtogara\.bg/);
  });
  it("спирките вървят напред по трасето", () => {
    for (const r of app.routes) for (let i = 1; i < r.stops.length; i++) expect(r.stops[i].along).toBeGreaterThanOrEqual(r.stops[i - 1].along);
  });
  it("проекция на точка върху линия", () => {
    const pts = [toXY(23, 42), toXY(23.1, 42)], cum = cumulative(pts);
    const p = project(pts, cum, toXY(23.05, 42.0005));
    expect(Math.abs(p.along - cum[1] / 2)).toBeLessThan(5);
  });
});

describe("търсене на маршрут", () => {
  it("Бургас → Поморие намира междуградската линия", () => {
    const res = app.router.options(burgas, pomorie);
    expect(res.length).toBeGreaterThan(0);
    // директен междуградски автобус (линията може да е „Бургас – Поморие“ или по-дълга, която минава през Поморие)
    const rides = res[0].legs.filter(l => l.type === "ride");
    expect(rides.length).toBe(1);
    expect(rides[0].kind).toMatch(/извънградска/);
  });
  it("в обратна посока намира обратната линия", () => {
    const r = app.router.options(pomorie, burgas)[0].legs.find(l => l.type === "ride");
    expect(r.board.lat).toBeGreaterThan(r.alight.lat); // от Поморие (север) към Бургас (юг)
  });
  it("слизането е винаги след качването", () => {
    for (const o of app.router.options(burgas, pomorie)) for (const l of o.legs.filter(x => x.type === "ride")) expect(l.alight.idx).toBeGreaterThan(l.board.idx);
  });
  it("от всяка точка до всяка точка има маршрут, а участъците без линия са отбелязани", () => {
    const o = app.router.options({ lat: 43.99, lon: 22.88 }, { lat: 41.575, lon: 24.71 }, 1)[0];
    expect(o.legs.length).toBeGreaterThan(0);
    expect(o.legs.some(l => l.type === "train")).toBe(true);
    for (const l of o.legs) expect(["walk", "gap", "ride", "train"]).toContain(l.type);
  });
  it("София център → Младост с метро", () => {
    const o = app.router.options({ lat: 42.6966, lon: 23.3216 }, { lat: 42.6505, lon: 23.379 }, 1)[0];
    expect(o.legs.find(l => l.type === "ride").kind).toBe("метро");
  });
});

describe("алгоритъмът на живо", () => {
  const id = "O6886849"; // Стара Загора: кв. Зора – с. Калояновец (OpenStreetMap)
  app.watch([id]);
  app.advance(200); // (без зрители линията спира след 5 минути)
  const vs = app.tracker.snapshot(app.sim.t).filter(v => v.line === id);
  const truth = app.sim.truth(new Set([id]));

  it("симулира само линията, която се гледа", () => {
    expect([...app.sim.active.keys()]).toEqual([id]);
  });
  it("открива автобусите по линията", () => {
    expect(vs.filter(v => v.kind === "bus").length).toBeGreaterThanOrEqual(Math.max(1, truth.length - 1));
  });
  it("позицията е близо до истинската", () => {
    for (const b of vs.filter(v => v.kind === "bus" && !v.arrived)) {
      const d = Math.min(...truth.map(t => Math.hypot((t.lat - b.lat) * 110540, (t.lon - b.lon) * 81800)));
      expect(d).toBeLessThan(400);
    }
  });
  it("дава прогноза за пристигане до спирка преди автобуса", () => {
    const r = app.byId.get(id);
    const all = r.stops.flatMap((s, i) => app.tracker.arrivals(id, i, app.sim.t));
    expect(all.length).toBeGreaterThan(0);
    expect(all[0].mins).toBeGreaterThanOrEqual(0);
  });
});

describe("профили", () => {
  it("регистрация, вход и запазено място без местоположение в профила", () => {
    const n = "test" + Date.now();
    const r = app.users.register(n, "parola123");
    expect(r.token).toBeTruthy();
    expect(app.users.login(n, "greshna").error).toBeTruthy();
    const u = app.users.update(r.token, { places: { home: { label: "Дом", lat: 42.5, lon: 27.4 } } });
    expect(u.data.places.home.label).toBe("Дом");
    expect(JSON.stringify(app.users.db.users[n])).not.toContain("parola123");
    app.users.remove(r.token);
  });
});
