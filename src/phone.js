// Приложението в телефона на пътника.
// Изпраща анонимни точки на всеки 10 секунди, само докато пътникът е в автобуса.
import "./phone.css";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const post = (p, b) => fetch(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then(r => r.json());
const app = $("app");
let LINES = [], line = null, trip = null;

const KX = 111320 * Math.cos(42.7 * Math.PI / 180), KY = 110540;

function choose() {
  app.innerHTML = `<h2>На коя линия се качваш?</h2>
    <input id="q" placeholder="напр. Петрич" autocomplete="off"><div id="res" class="list"></div>
    <p class="small">Не е задължително: ако не избереш, системата сама ще разбере линията по пътя.</p>`;
  const show = () => {
    const q = $("q").value.trim().toLowerCase();
    const res = LINES.filter(l => !q || l.name.toLowerCase().includes(q) || (l.ref || "").toLowerCase() === q).slice(0, 30);
    $("res").innerHTML = res.map(l => `<button data-id="${l.id}"><b>${esc(l.name)}</b><small>${esc(l.kind)} · ${l.stops} спирки</small></button>`).join("");
    $("res").querySelectorAll("button").forEach(b => b.onclick = async () => { line = await fetch(`/api/route/${b.dataset.id}`).then(r => r.json()); pickStop(); });
  };
  $("q").oninput = show; show();
}

function pickStop() {
  app.innerHTML = `<button class="link" id="back">← назад</button><h2>${esc(line.name)}</h2><p>Къде се качи?</p>
    <div class="list">${line.stops.slice(0, -1).map((s, i) => `<button data-i="${i}">${esc(s.name)}</button>`).join("")}</div>`;
  $("back").onclick = choose;
  app.querySelectorAll(".list button").forEach(b => b.onclick = () => start(+b.dataset.i));
}

function start(stopIdx) {
  const real = window.isSecureContext && "geolocation" in navigator && !window.frameElement;
  trip = { id: Math.random().toString(36).slice(2, 10), stopIdx, real, status: null, watch: null, timer: null, sent: 0 };
  if (real) {
    trip.watch = navigator.geolocation.watchPosition(pos => { trip.pos = [pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy]; }, () => { trip.real = false; startDemo(); }, { enableHighAccuracy: true });
    trip.timer = setInterval(sendReal, 10000);
  } else startDemo();
  render();
}

// Демо режим: телефонът "се движи" по линията (с престой на спирките)
function startDemo() {
  const P = line.geom.map(([lon, lat]) => [lon * KX, lat * KY]);
  const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  // спирките по трасето, всяка търсена само напред от предишната (важно за кръгови линии)
  let from = 0;
  const stopAlong = line.stops.map(s => {
    const p = [s.lon * KX, s.lat * KY]; let best = null, good = null;
    for (let i = 1; i < P.length; i++) {
      if (cum[i] < from) continue;
      const a = P[i - 1], b = P[i], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
      let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0; t = Math.max(L ? Math.max(0, (from - cum[i - 1]) / L) : 0, Math.min(1, t));
      const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), al = cum[i - 1] + t * L;
      if (!best || d < best[0]) best = [d, al];
      if (good) { if (al > good[2]) break; if (d < good[0]) { good[0] = d; good[1] = al; } } else if (d < 45) good = [d, al, al + 400];
    }
    from = (good || best)[1];
    return from;
  });
  const at = d => { let i = 1; while (i < cum.length - 1 && cum[i] < d) i++; const t = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return [(P[i - 1][0] + t * (P[i][0] - P[i - 1][0])) / KX, (P[i - 1][1] + t * (P[i][1] - P[i - 1][1])) / KY]; };
  trip.demo = { along: stopAlong[trip.stopIdx], next: trip.stopIdx + 1, dwell: 40, stopAlong, at };
  clearInterval(trip.timer);
  // на всеки 2 секунди: движение с около 45 км/ч и престой 30 секунди на спирките
  trip.timer = setInterval(() => {
    const D = trip.demo;
    if (D.dwell > 0) D.dwell -= 2;
    else {
      D.along += 25;
      if (D.next < D.stopAlong.length && D.along >= D.stopAlong[D.next]) { D.along = D.stopAlong[D.next]; D.dwell = 30; D.next++; }
    }
    const [lon, lat] = D.at(D.along);
    send(lat, lon);
    if (D.next >= D.stopAlong.length && D.dwell <= 0) stop(true);
  }, 2000);
}

async function sendReal() { if (trip?.pos) send(trip.pos[0], trip.pos[1], trip.pos[2]); }
async function send(lat, lon, acc) {
  try {
    // в демо режим добавяме малък шум, както при истински GPS
    const noise = trip.real ? 0 : 0.0002;
    trip.status = await post("/api/ping", { real: trip.real, device: trip.id, lat: lat + (Math.random() - 0.5) * noise, lon: lon + (Math.random() - 0.5) * noise, acc: acc ?? null, line: line.id });
    trip.sent++;
    trip.next = trip.status.next;
  } catch { trip.status = { error: true }; }
  render();
}

function stop(arrived) {
  if (!trip) return;
  clearInterval(trip.timer);
  if (trip.watch != null) navigator.geolocation.clearWatch(trip.watch);
  const sent = trip.sent;
  trip = null;
  app.innerHTML = `<div class="done"><div class="big">✓</div><h2>${arrived ? "Пристигна!" : "Спря споделянето"}</h2><p>Изпрати ${sent} анонимни точки. Те ще бъдат изтрити след края на курса.</p><button class="primary" id="again">Ново пътуване</button></div>`;
  $("again").onclick = choose;
}

function render() {
  if (!trip) return;
  const s = trip.status || {};
  const kindTxt = s.kind === "bus" ? "Автобусът е потвърден ✓" : s.kind === "candidate" ? "Проверява се…" : s.kind === "notbus" ? "Не прилича на автобус" : "Свързване…";
  app.innerHTML = `<div class="sharing"><span class="pulse"></span>Споделяш анонимно</div>
    <h2>${esc(line.name)}</h2>
    <div class="card"><small>Статус</small><b>${kindTxt}</b>${s.group ? `<small>група #${s.group} · ${s.phones} потвърдени телефона · увереност ${s.confidence || 0}%</small>` : ""}${s.rejected ? `<small>Точката не е приета: ${esc(s.rejected)}</small>` : ""}</div>
    ${trip.next ? `<div class="card"><small>Следваща спирка</small><b>${esc(trip.next.name)}</b><small>след около ${trip.next.mins} мин (${trip.next.eta})</small></div>` : ""}
    <p class="small">${trip.real ? "Използва се GPS на телефона." : "Демо режим: телефонът се движи по линията симулирано (за истински GPS е нужен HTTPS адрес)."} Изпратени точки: ${trip.sent}. Анонимен ID: ${trip.id.slice(0, 4)}…, сменя се при всяко пътуване.</p>
    <button class="danger" id="off">Слязох · спри споделянето</button>`;
  $("off").onclick = () => stop(false);
}

fetch("/api/routes").then(r => r.json()).then(l => { LINES = l; choose(); });
