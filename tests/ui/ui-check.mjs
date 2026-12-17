// Автоматична проверка на интерфейса: „разцъкване“ на всичко в истински браузър (Playwright).
//   node tests/ui/ui-check.mjs http://localhost:3000        (или адреса във Vercel)
// Нужно е: npm i -D playwright && npx playwright install chromium
import { chromium, devices } from "playwright";

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const results = [];
let page, errors = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function check(name, fn) {
  const before = errors.length;
  try { await fn(); const newErr = errors.slice(before).filter(e => !/favicon|ERR_ABORTED|net::ERR|tiles|openfreemap|arcgisonline|opentopomap|status of 4/.test(e));
    if (newErr.length) throw new Error("грешки в конзолата: " + newErr.join(" | ").slice(0, 300));
    results.push([true, name]); console.log("✓", name); }
  catch (e) { results.push([false, name, e.message]); console.log("✗", name, ":", e.message.split("\n")[0]); await page.screenshot({ path: `ui-fail-${results.length}.png` }).catch(() => {}); }
}
const expect = (c, msg) => { if (!c) throw new Error(msg); };
async function open(p, opts = {}) {
  page = await p.newPage(opts);
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  page.on("dialog", d => { errors.push("неочакван диалог: " + d.message()); d.dismiss(); });
  return page;
}
async function choose(field, text) {
  await page.fill(`#${field}`, text);
  // изчакваме истинските резултати (не само „Моето местоположение“)
  const btn = page.locator(`#${field}Res button`, { hasText: text }).first();
  await btn.waitFor({ timeout: 10000 });
  await btn.click();
}
async function plan(a, b) {
  await choose("from", a); await choose("to", b);
  await page.waitForSelector(".opt", { timeout: 30000 });
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 }, permissions: ["clipboard-read", "clipboard-write"] });
await open(ctx);

await check("страницата се зарежда, има заглавие и приветствие", async () => {
  await page.goto(`${BASE}/?test=1`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".welcome h2", { timeout: 15000 });
  expect((await page.title()).includes("рейсът"), "заглавие");
  expect(await page.locator("#avatar svg").count() === 1, "иконата на профила липсва");
});
await check("картата се зарежда (MapLibre)", async () => {
  await page.waitForFunction(() => window.krMap && window.krMap.isStyleLoaded(), null, { timeout: 20000 });
});
await check("търсене на място показва падащ списък", async () => {
  await page.fill("#from", "Бург");
  await page.locator("#fromRes button", { hasText: "Бургас" }).first().waitFor({ timeout: 10000 });
  expect(await page.locator("#fromRes button").count() > 1, "малко резултати");
});
await check("опит за HTML/скрипт в полето не се изпълнява", async () => {
  await page.fill("#from", '<img src=x onerror=alert(1)>');
  await sleep(800);
  expect(await page.locator("#fromRes img").count() === 0, "HTML се вмъкна в страницата");
  await page.fill("#from", "");
});
await check("маршрут София център → Младост: варианти с време и лента", async () => {
  await plan("Сердика", "Младост 1");
  expect(await page.locator(".opt").count() >= 1, "няма варианти");
  expect(await page.locator(".opt .strip").count() >= 1, "няма лента");
  expect(/\d/.test(await page.locator(".opt-top b").first().innerText()), "няма време");
});
await check("бутонът ⇅ разменя откъде и докъде", async () => {
  const a = await page.inputValue("#from"), b = await page.inputValue("#to");
  await page.click("#swap"); await page.waitForSelector(".opt", { timeout: 30000 });
  expect(await page.inputValue("#from") === b && await page.inputValue("#to") === a, "не се размениха");
  await page.click("#swap"); await page.waitForSelector(".opt", { timeout: 30000 });
});
await check("„Следващ курс“ и „По-рано“ сменят часа", async () => {
  await page.click("#later"); await page.waitForSelector(".opt", { timeout: 30000 });
  expect((await page.innerText("#whenBtn")).includes("Тръгване в"), "часът не се смени");
  await page.click("#earlier"); await page.waitForSelector(".opt", { timeout: 30000 });
});
await check("„Пристигане до“ с дата и час", async () => {
  await page.click("#whenBtn"); await page.click('[data-m="arr"]');
  await page.fill("#whenAt", "2027-03-10T08:30"); await page.click("#whenOk");
  await page.waitForSelector(".opt", { timeout: 30000 });
  expect((await page.innerText(".res-head")).includes("Пристигане до"), "няма надпис");
  await page.click("#whenBtn"); await page.click('[data-m="now"]'); await page.click("#whenOk");
  await page.waitForSelector(".opt", { timeout: 30000 });
});
await check("предпочитание „Без влак“ се помни и показва", async () => {
  await page.click("#whenBtn"); await page.check('[data-p="notrain"]'); await page.click("#whenOk");
  await page.waitForSelector(".opt", { timeout: 30000 });
  expect((await page.innerText("#whenBtn")).includes("1 предпочитание"), "няма брояч");
  await page.click("#whenBtn"); await page.uncheck('[data-p="notrain"]'); await page.click("#whenOk");
  await page.waitForSelector(".opt", { timeout: 30000 });
});
await check("отваряне на вариант: стъпки, кутия на живо, бутони", async () => {
  await page.click(".opt");
  await page.waitForSelector(".step.ride", { timeout: 10000 });
  await page.waitForSelector("#livebox", { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector("#livebox .spin"), null, { timeout: 25000 });
  expect(await page.locator("#alarmBtn").count() === 1, "няма будилник");
  expect(await page.locator("#rideBtn").count() === 1, "няма „Качих се“");
});
await check("будилникът се включва и изключва", async () => {
  await page.click("#alarmBtn"); expect((await page.innerText("#alarmBtn")).includes("Ще те събудя"), "не се включи");
  await page.click("#alarmBtn"); expect((await page.innerText("#alarmBtn")).includes("Събуди ме"), "не се изключи");
});
await check("споделяне на живо: връзката се отваря като изглед за приятел", async () => {
  await page.click("#liveShareBtn"); await sleep(1500);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(/#s=[a-z0-9]+/.test(link), "няма връзка: " + link);
  const p2 = await ctx.newPage(); await p2.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await p2.waitForSelector(".watch", { timeout: 15000 });
  expect((await p2.innerText(".watch")).includes("СПОДЕЛЕНО"), "няма изглед");
  await p2.close();
  await page.click("#liveShareBtn");
});
await check("„← Варианти“ връща към списъка", async () => {
  await page.click("#back"); await page.waitForSelector(".opt", { timeout: 30000 });
});
await check("профил: регистрация, запазване на маршрут, изход", async () => {
  await page.click("#avatar"); await page.waitForSelector("#pName");
  await page.fill("#pName", "ui" + Date.now().toString(36)); await page.fill("#pPass", "parola123"); await page.click("#pReg");
  await page.waitForSelector(".pp-user", { timeout: 8000 });
  await page.click("#pClose");
  await page.waitForSelector("#saveRoute", { timeout: 30000 }); await page.click("#saveRoute"); await sleep(700);
  await page.click("#avatar"); await page.waitForSelector(".pp-user");
  expect(await page.locator("[data-go]").count() >= 1, "маршрутът не е запазен");
  await page.click("#pOut"); await page.waitForSelector("#pName");
});
await check("тестовият профил за журито влиза", async () => {
  await page.fill("#pName", "test"); await page.fill("#pPass", process.env.TEST_PASSWORD || "noit2027"); await page.click("#pLogin");
  await page.waitForSelector(".pp-user", { timeout: 8000 });
  await page.click("#pOut"); await page.waitForSelector("#pName");
});
await check("грешна парола показва съобщение", async () => {
  await page.fill("#pName", "test"); await page.fill("#pPass", "greshna1"); await page.click("#pLogin");
  await page.waitForFunction(() => document.querySelector("#pErr")?.textContent.length > 0, null, { timeout: 5000 });
});
await check("тъмна тема и сива карта", async () => {
  await page.click('[data-theme="dark"]');
  expect(await page.evaluate(() => document.documentElement.dataset.theme) === "dark", "темата не се смени");
  await page.waitForFunction(() => document.documentElement.dataset.map === "grey", null, { timeout: 8000 });
  await page.click('[data-theme="light"]');
});
await check("вид на картата: сателит и релеф", async () => {
  await page.click('[data-mapt="satellite"]'); await page.waitForFunction(() => document.documentElement.dataset.map === "satellite");
  await page.click('[data-mapt="terrain"]'); await page.waitForFunction(() => document.documentElement.dataset.map === "terrain");
  await page.click('[data-mapt="auto"]');
});
await check("английски език и обратно", async () => {
  await page.click('[data-lang="en"]'); await sleep(500);
  expect((await page.innerText(".brand b")).includes("WHERE") || (await page.innerText(".brand b")).includes("Where"), "не е на английски");
  expect((await page.getAttribute("#from", "placeholder")) === "From?", "полето не е преведено");
  await page.click('[data-lang="bg"]'); await sleep(500);
});
await check("големи букви и бутони", async () => {
  // с клавиатура (Tab + интервал), както би го ползвал човек без мишка
  await page.focus("#pLarge"); await page.keyboard.press("Space");
  expect(await page.evaluate(() => document.documentElement.classList.contains("large")), "не се включи");
  await page.focus("#pLarge"); await page.keyboard.press("Space");
  expect(!(await page.evaluate(() => document.documentElement.classList.contains("large"))), "не се изключи");
});
await check("„Как работи“ и „Пътувам“ се отварят и затварят", async () => {
  await page.click("#pInfo"); await page.waitForSelector("#modalBody .prose"); await page.click("#modalClose");
  await page.click("#avatar"); await page.click("#pPhone"); await page.waitForSelector("#modalBody iframe"); await page.click("#modalClose");
});
await check("щракване по картата: отдалеч приближава, отблизо „Оттук/Дотук“, второ щракване скрива", async () => {
  await page.evaluate(() => window.krMap.jumpTo({ center: [25.3, 42.7], zoom: 7 }));
  await sleep(400); await page.mouse.click(800, 400); await sleep(1300);
  expect(await page.evaluate(() => window.krMap.getZoom()) > 13, "не приближи");
  await page.mouse.click(820, 420); await page.waitForSelector(".maplibregl-popup", { timeout: 5000 });
  await page.mouse.click(700, 300); await sleep(400);
  expect(await page.locator(".maplibregl-popup").count() === 0, "не се скри");
});
await check("табло на спирка в София", async () => {
  await page.evaluate(() => window.krMap.jumpTo({ center: [23.3220, 42.6974], zoom: 17 }));
  await page.waitForFunction(() => window.krMap.getSource("stops")?._data?.features?.length > 0 || window.krMap.querySourceFeatures("stops").length > 0, null, { timeout: 10000 });
  await sleep(800);
  const pt = await page.evaluate(() => { const f = window.krMap.queryRenderedFeatures({ layers: ["stops"] })[0]; if (!f) return null; const p = window.krMap.project(f.geometry.coordinates); const r = window.krMap.getCanvas().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; });
  expect(pt, "няма видими спирки");
  await page.mouse.click(pt[0], pt[1]);
  await page.waitForSelector(".sboard .srows", { timeout: 10000 });
  await page.mouse.click(600, 200);
});
await check("сървърна грешка не оставя вечно „Търсене…“", async () => {
  await page.route("**/api/plan**", r => r.abort());
  await page.click("#swap"); await sleep(1500);
  expect(await page.locator(".loading").count() === 0, "остана да зарежда");
  expect(await page.locator(".note").count() === 1, "няма съобщение за грешка");
  await page.unroute("**/api/plan**");
});
await check("допълнителни функции: превключвателите се пазят", async () => {
  await page.goto(`${BASE}/?test=1`, { waitUntil: "domcontentloaded" }); await page.waitForSelector(".welcome h2");
  await page.click("#avatar");
  expect(await page.locator("[data-x]").count() === 6, "няма 6 превключвателя");
  await page.locator('[data-x="prices"]').check({ force: true }); await page.waitForSelector("#pFuel");
  await page.fill("#pFuel", "1.4"); await page.locator("#pFuel").dispatchEvent("change");
  await page.click("#pClose");
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem("kr-settings")));
  expect(st.x.prices === true && st.fuel === 1.4, "настройките не са запазени");
});
await check("цена и CO₂ при включена функция; сигнали извън големите градове", async () => {
  await plan("Средец", "Бургас");
  expect(await page.locator(".opt .money").count() > 0, "няма ред с цена");
  await page.locator(".opt").first().click();
  await page.waitForSelector(".reports .rbtns button", { timeout: 10000 });
  expect(await page.locator(".reports .rbtns button").count() === 3, "няма трите бутона за сигнал");
  expect(await page.locator(".rel").count() > 0, "няма ред за точност");
  await page.locator(".reports .rbtns button").nth(1).click();
  await page.waitForSelector(".reports li", { timeout: 10000 });
  await page.click("#back");
});
await check("карта за общините се отваря от профила", async () => {
  await page.click("#avatar"); await page.click("#pDemand");
  await page.waitForSelector("#modalBody h3", { timeout: 10000 });
  expect((await page.textContent("#modalBody h3")).includes("общините"), "заглавие");
  if (await page.locator("#demShow").count()) { await page.click("#demShow"); await page.waitForSelector("#demChip"); await page.click("#demChip"); }
  else await page.click("#modalClose");
  await page.click("#avatar"); await page.locator('[data-x="prices"]').uncheck({ force: true }); await page.click("#pClose");
});
await page.close();

// мобилен изглед
const mctx = await browser.newContext({ ...devices["iPhone 13"], permissions: ["clipboard-read", "clipboard-write"] });
await open(mctx);
await check("телефон: панелът е отдолу, търсенето работи", async () => {
  await page.goto(`${BASE}/?test=1`); await page.waitForSelector(".welcome h2", { timeout: 15000 });
  const box = await page.locator(".panel").boundingBox();
  expect(box.y > 200, "панелът не е отдолу");
  await plan("Сердика", "Младост 1");
});
await check("телефон: профилът се събира на екрана и няма ред „Пътувам“", async () => {
  await page.click("#avatar"); await page.waitForSelector("#profile:not(.hidden)");
  const b = await page.locator("#profile").boundingBox();
  expect(b.x >= 0 && b.x + b.width <= 395, "излиза извън екрана");
  expect(!(await page.locator("#pPhone").isVisible()), "„Пътувам“ се вижда на телефон");
  await page.click("#pClose");
});
await check("телефон: няма хоризонтално превъртане", async () => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "страницата е по-широка от екрана");
});
await check("приложението за телефона (phone.html) се отваря", async () => {
  await page.goto(`${BASE}/phone.html`); await page.waitForSelector("#q", { timeout: 15000 });
  await page.fill("#q", "94"); await sleep(600);
  expect(await page.locator("#res button").count() > 0, "няма линии");
});
await browser.close();

const bad = results.filter(r => !r[0]);
console.log(`\n${results.length - bad.length} от ${results.length} проверки минаха.`);
if (bad.length) { console.log("Неуспешни:"); for (const b of bad) console.log(" -", b[1], ":", b[2]); }
process.exit(bad.length ? 1 : 0);
