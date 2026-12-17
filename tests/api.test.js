// Тестове на REST програмния интерфейс (без истински сървър: заявките се подават директно)
import { describe, it, expect } from "vitest";
import { createApp } from "../server/app.js";

const app = createApp({ autoStart: false });
let ip = 0;
function call(url, method = "GET", body, headers = {}) {
  return new Promise(done => {
    const raw = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
    const req = { url, method, headers: { "x-forwarded-for": headers.ip || `10.0.0.${++ip % 250}`, ...headers }, socket: {}, on(ev, fn) { if (ev === "data" && raw) fn(raw); if (ev === "end") fn(); } };
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, writeHead(c, h) { this.statusCode = c; Object.assign(this.headers, h || {}); }, write() {}, end(x) { let j = null; try { j = JSON.parse(x); } catch { /* текст */ } done({ status: this.statusCode, body: j, text: String(x) }); } };
    app.handle(req, res, () => done({ status: 404, body: null }));
  });
}

describe("маршрути", () => {
  it("връща до 3 варианта с части пеша и с превозно средство", async () => {
    const r = await call("/api/plan?from=42.6966,23.3216,400&to=42.6505,23.379,400");
    expect(r.status).toBe(200);
    expect(r.body.length).toBeGreaterThan(0);
    expect(r.body.length).toBeLessThanOrEqual(3);
    for (const o of r.body) { expect(o.mins).toBeGreaterThan(0); expect(o.legs.length).toBeGreaterThan(0); }
  });
  it("без начална точка връща ясна грешка", async () => {
    const r = await call("/api/plan?to=42.6,23.3");
    expect(r.status).toBe(400);
    expect(r.body.error).toBeTruthy();
  });
  it("„пристигане до“ дава варианти, които пристигат навреме", async () => {
    const r = await call("/api/plan?from=42.6966,23.3216,400&to=42.6505,23.379,400&at=2027-03-10T08:30&mode=arr");
    expect(r.status).toBe(200);
    for (const o of r.body) if (o.end) expect(o.end).toBeLessThanOrEqual(8.5 * 3600);
  });
  it("„без влак“ не съдържа влак", async () => {
    const r = await call("/api/plan?from=42.4937,27.4721,400&to=42.6966,23.3216,400&pref=notrain");
    for (const o of r.body) expect(o.legs.some(l => l.type === "train")).toBe(false);
  });
  it("„без прекачване“ дава вариант с най-много едно превозно средство, когато има такъв", async () => {
    const r = await call("/api/plan?from=42.6966,23.3216,400&to=42.6505,23.379,400&pref=notransfer");
    expect(r.body.some(o => o.transfers === 0)).toBe(true);
  });
});

describe("междуградски линии и участъци без линия", () => {
  it("Слънчев бряг → Созопол: с автобус по официалното разписание, без такси", async () => {
    const r = await call("/api/plan?from=42.6913,27.7065,400&to=42.4196,27.6950,400");
    const ride = r.body[0].legs.find(l => l.name === "Бургас – Созопол");
    expect(ride).toBeTruthy();
    expect(ride.schedule.deps.length).toBeGreaterThan(0);
    expect(r.body[0].gapKm).toBe(0);
  });
  it("участък без линия под 2 км е пеша, а не с такси", async () => {
    for (const q of ["from=42.6913,27.7065,400&to=42.4196,27.6950,400", "from=42.4937,27.4721,400&to=42.5684,27.6168,400"]) {
      const r = await call("/api/plan?" + q);
      for (const o of r.body) for (const l of o.legs) if (l.type === "gap") expect(l.m).toBeGreaterThan(2000);
    }
  });
});

describe("подредба на вариантите", () => {
  const legsOf = o => o.legs.map(l => l.type);
  it("ако има вариант само с транспорт, не се показва „автобус + такси“", async () => {
    for (const q of ["from=42.6913,27.7065,400&to=42.4196,27.6950,400", "from=42.7050,27.7130,400&to=42.4196,27.6950,400", "from=42.6913,27.7065,400&to=42.4196,27.6950,400&pref=access", "from=42.6913,27.7065,400&to=42.4196,27.6950,400&pref=notransfer"]) {
      const r = await call("/api/plan?" + q);
      expect(r.body[0].gapKm, q).toBe(0);
      for (const o of r.body) { const t = legsOf(o); expect(t.includes("gap") && (t.includes("ride") || t.includes("train")), q).toBe(false); }
    }
  });
  it("Бургас → Слънчев бряг: директен автобус по официалното разписание", async () => {
    const r = await call("/api/plan?from=42.4937,27.4721,400&to=42.6913,27.7065,400&at=2027-03-10T11:00");
    const ride = r.body[0].legs.find(l => l.type === "ride");
    expect(ride.name).toMatch(/Слънчев бряг/);
    expect(ride.schedule.deps.length).toBeGreaterThan(0);
    expect(r.body[0].legs.filter(l => l.type === "ride").length).toBe(1);
  });
  it("Бургас → Поморие: без обиколка през Слънчев бряг", async () => {
    const r = await call("/api/plan?from=42.4937,27.4721,400&to=42.5585,27.6427,400&at=2027-03-10T11:00");
    for (const o of r.body) expect(o.legs.filter(l => l.type === "ride").length).toBe(1);
  });
  it("Бургас → Царево: курсът „само понеделник и петък“ не излиза във вторник", async () => {
    const mon = await call("/api/plan?from=42.4937,27.4721,400&to=42.1703,27.8483,400&at=2027-03-08T15:00");
    const tue = await call("/api/plan?from=42.4937,27.4721,400&to=42.1703,27.8483,400&at=2027-03-09T15:00");
    const deps = r => r.body.flatMap(o => o.legs.filter(l => l.type === "ride" && l.schedule).flatMap(l => l.schedule.deps.filter(d => !d.next).map(d => d.dep)));
    expect(deps(mon)).toContain("15:30");
    expect(deps(tue)).not.toContain("15:30");
  });
  it("линия, която днес вече не върви, не се предлага като вариант", async () => {
    const r = await call("/api/plan?from=42.4937,27.4721,400&to=42.2680,27.7560,400&at=2027-03-10T13:00");
    for (const o of r.body) for (const l of o.legs) if (l.type === "ride" && String(l.route).startsWith("OFF-") && /^Бургас/.test(l.name)) expect(l.schedule, l.name).toBeTruthy();
  });
  it("София → Ловеч: директен автобус от Централна автогара с разписание", async () => {
    const r = await call("/api/plan?from=42.7095,23.3220,400&to=43.1370,24.7170,400&at=2027-03-10T09:00");
    const ride = r.body[0].legs.find(l => l.type === "ride");
    expect(ride.name).toMatch(/Ловеч/);
    expect(ride.schedule.deps.length).toBeGreaterThan(0);
  });
  it("Бургас → Елхово: автобус от Автогара Запад", async () => {
    const r = await call("/api/plan?from=42.5030,27.4581,400&to=42.1730,26.5670,400&at=2027-03-10T12:00");
    expect(r.body[0].legs.some(l => l.type === "ride" && /Елхово/.test(l.name) && l.schedule)).toBe(true);
  });
  it("късно вечер автобусът за сутринта остава като вариант", async () => {
    const r = await call("/api/plan?from=42.6913,27.7065,400&to=42.4196,27.6950,400&at=2027-03-10T23:30");
    expect(r.body.some(o => o.legs.some(l => l.name === "Бургас – Созопол" && l.schedule))).toBe(true);
  });
});

describe("търсене и спирки", () => {
  it("търсенето намира град, гара и спирка", async () => {
    const r = await call("/api/search?q=" + encodeURIComponent("бургас"));
    expect(r.body.some(x => x.icon === "city")).toBe(true);
  });
  it("твърде кратко търсене връща празен списък", async () => {
    expect((await call("/api/search?q=a")).body).toEqual([]);
  });
  it("спирките се дават само за малка област (без претоварване)", async () => {
    expect((await call("/api/stops?bbox=22,41,29,44")).body).toEqual([]);
    expect((await call("/api/stops?bbox=23.31,42.69,23.33,42.70")).body.length).toBeGreaterThan(0);
  });
  it("табло на спирка връща списък с линии", async () => {
    const r = await call("/api/stopboard?lat=42.6974&lon=23.3220");
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.list)).toBe(true);
  });
  it("неизвестен адрес дава 404", async () => {
    expect((await call("/api/nesashtestvuva")).status).toBe(404);
  });
});

describe("профили и сигурност", () => {
  it("тестовият профил за журито съществува", async () => {
    const r = await call("/api/login", "POST", { name: "test", password: process.env.TEST_PASSWORD || "noit2027" });
    expect(r.body.token).toBeTruthy();
  });
  it("тестовият профил не може да се изтрие", async () => {
    const r = await call("/api/login", "POST", { name: "test", password: process.env.TEST_PASSWORD || "noit2027" });
    const d = await call("/api/me", "DELETE", undefined, { authorization: `Bearer ${r.body.token}` });
    expect(d.status).toBe(401);
  });
  it("грешна парола не пуска", async () => {
    expect((await call("/api/login", "POST", { name: "test", password: "greshna" })).status).toBe(401);
  });
  it("след 10 неуспешни опита от един адрес следва пауза", async () => {
    let last;
    for (let i = 0; i < 12; i++) last = await call("/api/login", "POST", { name: "x", password: "y" }, { ip: "9.9.9.9" });
    expect(last.status).toBe(429);
  });
  it("невалидни данни (не JSON) дават 400, а не срив", async () => {
    expect((await call("/api/login", "POST", "{неправилно", { ip: "8.8.8.8" })).status).toBe(400);
  });
  it("без вход профилът не се дава", async () => {
    expect((await call("/api/me")).status).toBe(401);
  });
  it("името с HTML не минава регистрацията", async () => {
    const r = await call("/api/register", "POST", { name: "<script>", password: "parola123" });
    expect(r.status).toBe(400);
  });
});

describe("точки от телефони", () => {
  it("приема точка и казва линията", async () => {
    const r = await call("/api/ping", "POST", { device: "apitest1", lat: 42.6974, lon: 23.322, acc: 10 });
    expect(r.status).toBe(200);
  });
  it("твърде честите точки от едно устройство се отказват", async () => {
    await call("/api/ping", "POST", { device: "apitest2", lat: 42.6974, lon: 23.322 });
    expect((await call("/api/ping", "POST", { device: "apitest2", lat: 42.6974, lon: 23.322 })).status).toBe(429);
  });
  it("точка без координати се отказва", async () => {
    expect((await call("/api/ping", "POST", { device: "apitest3" })).status).toBe(400);
  });
});

describe("споделено пътуване", () => {
  it("създаване, четене, обновяване и спиране", async () => {
    const c = await call("/api/share", "POST", { title: "А → Б", legs: [{ type: "walk", geom: [] }], active: 0 });
    expect(c.body.id).toMatch(/^[a-z0-9]{6,12}$/);
    expect((await call(`/api/share/${c.body.id}`)).body.title).toBe("А → Б");
    await call(`/api/share/${c.body.id}`, "PUT", { active: 1, eta: "10:00", status: "в автобуса" });
    expect((await call(`/api/share/${c.body.id}`)).body.active).toBe(1);
    await call(`/api/share/${c.body.id}`, "DELETE");
    expect((await call(`/api/share/${c.body.id}`)).status).toBe(404);
  });
});

describe("функции за провинцията", () => {
  const rural = { name: "Средец", lat: 42.3460, lon: 27.1790 }, sofia = { name: "Сердика", lat: 42.6977, lon: 23.3219 };
  it("сигнал от пътник: приема се извън големите градове, отказва се в София", async () => {
    expect((await call("/api/report", "POST", { route: "OFF-TEST", type: "full", stop: rural, device: "d1" })).body.ok).toBe(true);
    expect((await call("/api/report", "POST", { route: "OFF-TEST", type: "full", stop: sofia, device: "d2" })).status).toBe(400);
    const r = await call("/api/reports?routes=OFF-TEST");
    expect(r.body.reports["OFF-TEST"][0].type).toBe("full");
  });
  it("„не дойде“ се брои в точността на линията", async () => {
    await call("/api/report", "POST", { route: "OFF-TEST2", type: "notcame", stop: rural, device: "d3" });
    const r = await call("/api/reports?routes=OFF-TEST2");
    expect(r.body.reliability["OFF-TEST2"].n).toBe(1);
    expect(r.body.reliability["OFF-TEST2"].pct).toBe(0);
  });
  it("„Изчакай ме“ само до минута пеша от спирката", async () => {
    const far = await call("/api/waitme", "POST", { route: "OFF-W", stop: rural, pos: { lat: rural.lat + 0.01, lon: rural.lon }, device: "w1" });
    expect(far.status).toBe(400);
    const near = await call("/api/waitme", "POST", { route: "OFF-W", stop: rural, pos: { lat: rural.lat + 0.0003, lon: rural.lon }, device: "w2" });
    expect(near.body.ok).toBe(true);
    expect((await call("/api/waitme?route=OFF-W")).body.length).toBe(1);
  });
  it("предложено разписание: само с профил и само извън големите градове", async () => {
    expect((await call("/api/suggest", "POST", { stop: rural, times: "07:10" })).status).toBe(401);
    const lg = await call("/api/login", "POST", { name: "test", password: process.env.TEST_PASSWORD || "noit2027" });
    const h = { authorization: `Bearer ${lg.body.token}` };
    expect((await call("/api/suggest", "POST", { stop: sofia, times: "07:10" }, h)).status).toBe(400);
    const ok = await call("/api/suggest", "POST", { stop: rural, line: "Средец – Бургас", times: "06:40, 9.15 и 13:30", days: "1111100" }, h);
    expect(ok.body.ok).toBe(true);
    const list = (await call(`/api/suggest?lat=${rural.lat}&lon=${rural.lon}`)).body;
    expect(list[0].times).toEqual(["06:40", "09:15", "13:30"]);
  });
  it("търсене до място без линия се брои в картата за общините", async () => {
    await call("/api/plan?from=42.4937,27.4721,400&to=42.0480,27.6440,400");
    const d = (await call("/api/demand")).body;
    expect(d.cells.length).toBeGreaterThan(0);
    expect(d.cells.every(c => !(Math.abs(c.lat - 42.5) < 0.08 && Math.abs(c.lon - 27.47) < 0.1))).toBe(true); // Бургас не се брои
  });
  it("вариантите носят точност, знак „извън града“ и колко курса остават днес", async () => {
    const r = await call("/api/plan?from=42.5030,27.4581,400&to=42.3460,27.1790,400&at=2027-03-10T09:00");
    const ride = r.body[0].legs.find(l => l.type === "ride");
    expect(ride.rel).toBeTruthy();
    expect(typeof ride.schedule.left).toBe("number");
  });
  it("курсът само в учебни дни излиза само в режим „ученик“", async () => {
    const q = "/api/plan?from=42.5030,27.4581,400&to=42.6230,27.2930,400&at=2027-03-10T14:00";
    const deps = r => r.body.flatMap(o => o.legs.filter(l => l.schedule).flatMap(l => l.schedule.deps.map(d => d.dep)));
    expect(deps(await call(q))).not.toContain("14:15");
    expect(deps(await call(q + "&pref=student"))).toContain("14:15");
  });
});
