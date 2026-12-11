// Тестове на алгоритъма за засичане на автобуса по телефоните (версия 2)
import { describe, it, expect } from "vitest";
import { Tracker, theilSen, PARAMS } from "../server/tracker.js";
import { prepareRoute, toXY, toLonLat, pointAt } from "../server/geo.js";

// права изкуствена линия по ширина 42.7 от 23.30 до 23.40 (около 8 км), спирка на всеки ~800 м
const N = 11;
const geom = Array.from({ length: 41 }, (_, i) => [23.30 + i * 0.0025, 42.7]);
const stops = Array.from({ length: N }, (_, i) => ({ n: `Спирка ${i + 1}`, lat: 42.7, lon: 23.30 + i * 0.01 }));
const A = prepareRoute({ id: "A", name: "Линия А", kind: "градска", geom, stops });
const B = prepareRoute({ id: "B", name: "Линия А (обратно)", kind: "градска", geom: [...geom].reverse(), stops: [...stops].reverse() });

// позиция на превозно средство: 10 м/с, престой 25 секунди на всяка спирка
function busAlong(l, t, start = 0, speed = 10, dwell = 25) {
  let along = start, time = 0;
  for (const s of l.stops) {
    if (s.along <= along) continue;
    const need = (s.along - along) / speed;
    if (time + need >= t) return along + (t - time) * speed;
    time += need; along = s.along;
    if (time + dwell >= t) return along;
    time += dwell;
  }
  return Math.min(along, l.total);
}
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noisy = (l, along, m = 8) => {
  const [x, y] = pointAt(l.pts, l.cum, along);
  const [lon, lat] = toLonLat(x + (rnd() - 0.5) * 2 * m, y + (rnd() - 0.5) * 2 * m);
  return { lat, lon };
};
const run = (tr, phones, from, to, step = 5) => {
  for (let t = from; t <= to; t += step) {
    for (const ph of phones) {
      const along = ph.along(t);
      if (along == null) continue;
      tr.ingest({ device: ph.id, t, ...noisy(ph.l || A, along), acc: 10, line: ph.line ?? null });
    }
    tr.update(t);
  }
};

describe("устойчива скорост (Тейл–Сен)", () => {
  it("една грешна точка не променя скоростта", () => {
    const p = [0, 5, 10, 15, 20, 25].map(t => ({ t, along: t * 10 }));
    p[3].along = 900; // грешна точка
    expect(theilSen(p)).toBeCloseTo(10, 0);
  });
  it("спрял телефон има скорост около нула", () => {
    expect(Math.abs(theilSen([0, 5, 10, 15].map(t => ({ t, along: 500 + (t % 2) }))))).toBeLessThan(0.5);
  });
});

describe("филтър на точките", () => {
  const tr = new Tracker([A, B]);
  it("отхвърля точки с лоша точност", () => {
    expect(tr.ingest({ device: "x", t: 1, lat: 42.7, lon: 23.31, acc: 500 })).toBe("точност");
  });
  it("отхвърля невъзможен скок (над 160 км/ч)", () => {
    expect(tr.ingest({ device: "y", t: 10, lat: 42.7, lon: 23.31, acc: 10 })).toBeNull();
    expect(tr.ingest({ device: "y", t: 15, lat: 42.7, lon: 23.36, acc: 10 })).toBe("скок");
  });
  it("отхвърля повторена или стара точка", () => {
    expect(tr.ingest({ device: "y", t: 10, lat: 42.7, lon: 23.31, acc: 10 })).toBe("стара точка");
  });
  it("отхвърля невалидни координати", () => {
    expect(tr.ingest({ device: "z", t: 1, lat: NaN, lon: 23.31 })).toBe("координати");
  });
  it("точка далеч от всички линии не се свързва с линия", () => {
    expect(tr.ingest({ device: "w", t: 1, lat: 42.9, lon: 23.31, acc: 10 })).toBe("извън линия");
  });
});

describe("посока: двете посоки минават по едни и същи улици", () => {
  it("телефон, който се движи напред по А, се свързва с А, а не с обратната Б", () => {
    const tr = new Tracker([A, B]);
    run(tr, [{ id: "p1", along: t => busAlong(A, t, 1000) }], 0, 60);
    expect(tr.devices.get("p1").line).toBe("A");
  });
  it("телефон в обратна посока се свързва с Б", () => {
    const tr = new Tracker([A, B]);
    run(tr, [{ id: "p2", l: B, along: t => busAlong(B, t, 1000) }], 0, 60);
    expect(tr.devices.get("p2").line).toBe("B");
  });
});

describe("групиране на телефоните в автобус", () => {
  const tr = new Tracker([A, B]);
  const phones = [1, 2, 3, 4].map(i => ({ id: `bus${i}`, along: t => busAlong(A, t, 0) + i * 3 }));
  run(tr, phones, 0, 400);
  const vs = tr.vehicles.get("A").filter(v => v.members.size);
  it("четири телефона в един автобус дават една група", () => {
    expect(vs.length).toBe(1);
    expect(vs[0].members.size).toBe(4);
  });
  it("групата спира на спирките и се разпознава като автобус", () => {
    expect(vs[0].kind).toBe("bus");
    expect(vs[0].stopsServed.size).toBeGreaterThanOrEqual(2);
  });
  it("увереността е висока при 4 телефона и няколко спирки", () => {
    expect(tr.confidence(vs[0], 400)).toBeGreaterThan(80);
  });
  it("позицията на групата е близо до истинската", () => {
    expect(Math.abs(vs[0].along - busAlong(A, 400, 0))).toBeLessThan(60);
  });
  it("има прогноза за следващите спирки", () => {
    const next = tr.predict(A, vs[0], 400).find(p => !p.passed);
    expect(next && next.eta).toBeGreaterThan(400);
  });
});

describe("различни превозни средства", () => {
  it("два автобуса на 1,5 км един от друг са две групи", () => {
    const tr = new Tracker([A]);
    run(tr, [
      { id: "a1", along: t => busAlong(A, t, 0) }, { id: "a2", along: t => busAlong(A, t, 0) + 4 },
      { id: "b1", along: t => busAlong(A, t, 1500) }, { id: "b2", along: t => busAlong(A, t, 1500) + 4 }
    ], 0, 300);
    const vs = tr.vehicles.get("A").filter(v => v.members.size);
    expect(vs.length).toBe(2);
  });
  it("кола, която подминава спирките без да спира, не е автобус", () => {
    const tr = new Tracker([A]);
    run(tr, [{ id: "car", along: t => Math.min(A.total, t * 14) }], 0, 300);
    const v = tr.vehicles.get("A").find(x => x.members.has("car") || x.kind === "notbus");
    expect(v.kind).toBe("notbus");
    expect(tr.confidence(v, 300)).toBeLessThan(10);
  });
  it("пътник, който слезе, излиза от групата", () => {
    const tr = new Tracker([A]);
    const off = 200; // слиза в 200-ата секунда и остава на спирката
    run(tr, [
      { id: "s1", along: t => busAlong(A, t, 0) }, { id: "s2", along: t => busAlong(A, t, 0) + 3 },
      { id: "leaver", along: t => t < off ? busAlong(A, t, 0) + 5 : busAlong(A, off, 0) }
    ], 0, 420);
    const bus = tr.vehicles.get("A").find(v => v.members.has("s1"));
    expect(bus.members.has("leaver")).toBe(false);
  });
});

describe("общи отсечки", () => {
  it("две линии по една улица: телефоните без избрана линия пак са в една група", () => {
    const A2 = prepareRoute({ id: "A2", name: "Друга линия по същата улица", kind: "градска", geom, stops });
    const tr = new Tracker([A, A2]);
    run(tr, [1, 2, 3, 4].map(i => ({ id: `h${i}`, along: t => busAlong(A, t, 0) + i * 3 })), 0, 200);
    const groups = new Set([1, 2, 3, 4].map(i => tr.devices.get(`h${i}`).vehicle?.id));
    expect(groups.size).toBe(1);
  });
  it("увереността остава под 61%, докато групата не е потвърдена като автобус", () => {
    const tr = new Tracker([A]);
    run(tr, [1, 2, 3].map(i => ({ id: `c${i}`, along: t => 500 + t * 9 + i })), 0, 20);
    const v = tr.vehicles.get("A").find(x => x.members.size);
    expect(v.kind).not.toBe("bus");
    expect(tr.confidence(v, 20)).toBeLessThanOrEqual(60);
  });
});

describe("кръгова линия", () => {
  // отива по улицата и се връща по същата улица (като Х9)
  const loopGeom = [...geom, ...[...geom].reverse().slice(1)];
  const loopStops = [...stops, ...[...stops].reverse().slice(1)];
  const L = prepareRoute({ id: "L", name: "Кръгова", kind: "градска", geom: loopGeom, stops: loopStops });
  it("спирките на връщане са след спирките на отиване", () => {
    for (let i = 1; i < L.stops.length; i++) expect(L.stops[i].along).toBeGreaterThan(L.stops[i - 1].along);
  });
  it("телефон на връщане остава на правилното място по линията", () => {
    const tr = new Tracker([L]);
    const start = L.total * 0.6;
    run(tr, [{ id: "loop", l: L, line: "L", along: t => busAlong(L, t, start) }], 0, 120);
    expect(tr.devices.get("loop").along).toBeGreaterThan(L.total / 2);
  });
});

describe("поверителност", () => {
  it("точките на групата се изтриват, когато автобусът стигне последната спирка", () => {
    const tr = new Tracker([A]);
    run(tr, [1, 2, 3].map(i => ({ id: `e${i}`, along: t => busAlong(A, t, A.stops[N - 3].along) + i * 2 })), 0, 400);
    for (const i of [1, 2, 3]) expect(tr.devices.get(`e${i}`)?.pings.length || 0).toBeLessThanOrEqual(PARAMS.maxPings);
    expect(tr.pointsDeleted).toBeGreaterThan(0);
  });
});
