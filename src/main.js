import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import maplibregl from "maplibre-gl";
import { modeIcon, modeOf, MODES, uiIcon } from "./icons.js";

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// Език: български или английски (от профила)
const L = (bg, en) => settings.lang === "en" ? en : bg;
const KIND_EN = { "градска": "city bus", "извънградска": "intercity bus", "извънградска/друга": "suburban/intercity bus", "международна": "international bus", "трамвай": "tram", "тролейбус": "trolleybus", "метро": "metro" };
// текстовете от сървъра (търсачката) на английски
const subEn = t => settings.lang !== "en" ? t : t.replace(/^обл\. /, "province ").replace(/^спирка · (\d+) линия$/, "stop · $1 line").replace(/^спирка · (\d+) линии$/, "stop · $1 lines").replace(/^жп гара$/, "railway station").replace(/^гара /, "station ").replace(/^гр\. /, "").replace(/^с\. /, "");
const kindName = k => L(k, KIND_EN[k] || k);
const fmtDist = m => m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} ${L("км", "km")}` : `${Math.max(10, Math.round(m / 10) * 10)} ${L("м", "m")}`;
const fmtMin = m => m >= 60 ? `${Math.floor(m / 60)} ${L("ч", "h")} ${m % 60 ? (m % 60) + L(" мин", " min") : ""}` : `${m} ${L("мин", "min")}`;
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* няма */ } } };

// ---------- Профил и настройки ----------
const PLACES = () => [["home", uiIcon("home"), L("Дом", "Home")], ["work", uiIcon("work"), L("Работа", "Work")], ["school", uiIcon("school"), L("Училище", "School")]];
let token = store.get("kr-token", null), me = null;
let settings = { theme: "light", large: false, lang: "bg", ...store.get("kr-settings", {}) };
const call = (p, method = "GET", body) => fetch(p, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());

function applySettings() {
  const dark = settings.theme === "dark" || (settings.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.classList.toggle("large", !!settings.large);
  document.querySelector('meta[name="theme-color"]').content = dark ? "#101010" : "#f2f9fd";
  store.set("kr-settings", settings);
  setMapTheme(dark ? "dark" : "light");
}
async function saveSettings() { applySettings(); if (me) await call("/api/me", "PUT", { settings }); }

// ---------- Карта: векторна, рисувана с WebGL (както Google Maps) ----------
// Векторните плочки се рисуват от видеокартата, затова мащабирането е плавно (дробен мащаб),
// надписите остават остри, а при движение не се зареждат нови картинки.
const STYLES = { light: "https://tiles.openfreemap.org/styles/positron", dark: "https://tiles.openfreemap.org/styles/dark" };
const RASTER = dark => ({ version: 8, sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, attribution: "© сътрудниците на OpenStreetMap" } },
  layers: [{ id: "osm", type: "raster", source: "osm", paint: dark ? { "raster-brightness-max": .75, "raster-saturation": -.6 } : { "raster-saturation": -.4 } }] });
// Видове карта: стандартна (светла), сива, сателит, релеф. "auto" следва темата.
const SAT = { version: 8, sources: {
    sat: { type: "raster", tiles: ["server", "services"].map(h => `https://${h}.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`), tileSize: 256, maxzoom: 19, attribution: "Сателитни снимки © Esri, Maxar, Earthstar Geographics" },
    ref: { type: "raster", tiles: ["server", "services"].map(h => `https://${h}.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`), tileSize: 256, maxzoom: 19 } },
  // фон в цвета на снимките: ако някое квадратче се забави, не остава светло петно
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#3b4a3a" } }, { id: "sat", type: "raster", source: "sat", paint: { "raster-fade-duration": 0 } }, { id: "ref", type: "raster", source: "ref", paint: { "raster-fade-duration": 0 } }] };
const TOPO = { version: 8, sources: { topo: { type: "raster", tiles: ["https://a.tile.opentopomap.org/{z}/{x}/{y}.png", "https://b.tile.opentopomap.org/{z}/{x}/{y}.png", "https://c.tile.opentopomap.org/{z}/{x}/{y}.png"], tileSize: 256, maxzoom: 17, attribution: "© OpenTopoMap (CC-BY-SA), © сътрудниците на OpenStreetMap" } },
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#e8e4d8" } }, { id: "topo", type: "raster", source: "topo", paint: { "raster-fade-duration": 0 } }] };
// Сива карта: тъмният стил, пребоядисан в сиво, за да се виждат улиците и надписите.
const GREY = {
  background: { "background-color": "#3c3f44" }, water: { "fill-color": "#2b3f52" }, waterway: { "line-color": "#2b3f52" },
  landcover_ice_shelf: { "fill-color": "#4a4d52" }, landcover_glacier: { "fill-color": "#4a4d52" }, landuse_residential: { "fill-color": "#42454a" },
  landcover_wood: { "fill-color": "#3b4a3e" }, landuse_park: { "fill-color": "#3b4a3e" },
  building: { "fill-color": "#4b4f55", "fill-outline-color": "#575b61" }, "aeroway-area": { "fill-color": "#44474c" },
  "aeroway-taxiway": { "line-color": "#55595e" }, "aeroway-runway-casing": { "line-color": "#2e3034" }, "aeroway-runway": { "line-color": "#5a5e64" },
  road_area_pier: { "fill-color": "#3c3f44" }, road_pier: { "line-color": "#3c3f44" }, highway_path: { "line-color": "#575b61" },
  highway_minor: { "line-color": "#5e6268" }, highway_major_casing: { "line-color": "#2e3034" }, highway_major_inner: { "line-color": "#767b82" },
  highway_major_subtle: { "line-color": "#6a6e74" }, highway_motorway_casing: { "line-color": "#2e3034" }, highway_motorway_inner: { "line-color": "#8d9299" },
  highway_motorway_subtle: { "line-color": "#62666c" }, railway_transit: { "line-color": "#6a6e74" }, railway_minor: { "line-color": "#6a6e74" }, railway: { "line-color": "#6a6e74" },
  railway_transit_dashline: { "line-color": "#3c3f44" }, railway_minor_dashline: { "line-color": "#3c3f44" }, railway_dashline: { "line-color": "#3c3f44" },
  boundary_state: { "line-color": "#7a7f86" }, "boundary_country_z0-4": { "line-color": "#8a8f96" }, "boundary_country_z5-": { "line-color": "#8a8f96" },
  water_name: { "text-color": "#a9c3d8", "text-halo-color": "#2b3f52" }
};
let greyCache = null;
async function greyStyle() {
  if (greyCache) return greyCache;
  const st = await fetch(STYLES.dark).then(r => r.json());
  for (const ly of st.layers) {
    const g = GREY[ly.id];
    if (g) ly.paint = { ...ly.paint, ...g };
    else if (ly.type === "symbol") ly.paint = { ...ly.paint, "text-color": /highway/.test(ly.id) ? "#c9ccd0" : "#e6e8ea", "text-halo-color": "#2c2e32", "text-halo-width": 1.4 };
  }
  return (greyCache = st);
}
let mapKey = "", vectorOk = true;
// празен фон в цвета на темата, докато се зареди истинският стил (без премигване светло/тъмно при старт)
const startDark = document.documentElement.dataset.theme === "dark" || settings.theme === "dark" || (settings.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
const map = new maplibregl.Map({ container: "map", style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": startDark && (settings.map || "auto") === "auto" ? "#3c3f44" : "#eeeeee" } }] }, center: [25.3, 42.75], zoom: 6.3, minZoom: 5, maxZoom: 18.5,
  attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, fadeDuration: 120, renderWorldCopies: false });
map.touchZoomRotate.disableRotation();
if (/[?&]test=1/.test(location.search)) window.krMap = map; // само за автоматичните тестове на интерфейса
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
// неуспешно заредени квадратчета от сателита или релефа: опитваме пак след малко (иначе остават празни петна)
let retryTimer = null;
map.on("error", e => {
  const id = e?.sourceId;
  if (!["sat", "ref", "topo"].includes(id) || retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; const src = map.getSource(id); if (src?.setTiles && src.tiles) src.setTiles([...src.tiles]); }, 2500);
});
// ако векторните плочки не са достъпни, картата минава на обикновени (растерни)
map.on("error", e => { if (vectorOk && mapKey && !map.isStyleLoaded() && /tiles\.openfreemap/.test(String(e?.error?.message || e?.sourceId || "") + (e?.error?.url || ""))) { vectorOk = false; map.setStyle(RASTER(mapKey === "grey")); } });
setTimeout(() => { if (mapKey && !map.isStyleLoaded() && vectorOk && !["satellite", "terrain"].includes(mapKey)) { vectorOk = false; map.setStyle(RASTER(mapKey === "grey")); } }, 8000);
const MAP_TYPES = () => [["auto", L("По темата", "Match theme"), "map", "#5b6470"], ["light", L("Светла", "Light"), "map", "#5fb8e6"], ["grey", L("Сива", "Grey"), "map", "#555a61"],
  ["satellite", L("Сателит", "Satellite"), "satellite", "#2f6b3a"], ["terrain", L("Релеф", "Terrain"), "terrain", "#8a6a3a"]];
function setMapType(v) { settings.map = v; saveSettings(); renderMapMenu(); if (!$("profile").classList.contains("hidden")) openProfile(); }
function renderMapMenu() {
  const m = $("mapMenu"); if (!m) return;
  m.innerHTML = `<b>${L("Вид на картата", "Map type")}</b>` + MAP_TYPES().map(([v, n, ic, c]) => `<button data-map="${v}" class="${(settings.map || "auto") === v ? "on" : ""}">${uiIcon(ic, 30, c)}<span>${n}</span></button>`).join("");
  m.querySelectorAll("[data-map]").forEach(b => b.onclick = () => setMapType(b.dataset.map));
}
// бутон върху картата (като в Google Maps) за смяна на вида
map.addControl({
  onAdd() {
    const box = document.createElement("div"); box.className = "maplibregl-ctrl maplibregl-ctrl-group maptype";
    box.innerHTML = `<button type="button" id="mapTypeBtn">${uiIcon("layers", 22)}</button><div id="mapMenu" class="mapmenu hidden"></div>`;
    box.querySelector("#mapTypeBtn").onclick = e => { e.stopPropagation(); renderMapMenu(); $("mapTypeBtn").title = L("Вид на картата", "Map type"); $("mapMenu").classList.toggle("hidden"); };
    document.addEventListener("click", e => { if (!box.contains(e.target)) box.querySelector("#mapMenu").classList.add("hidden"); });
    return box;
  }, onRemove() {}
}, "bottom-right");
// theme: "light" или "dark"; видът на картата идва от settings.map
async function setMapTheme(theme) {
  const m = settings.map || "auto";
  const key = m === "auto" ? (theme === "dark" ? "grey" : "light") : m;
  if (key === mapKey) { if (typeof paintOverlay === "function") paintOverlay(); return; }
  mapKey = key;
  document.documentElement.dataset.map = key;
  if (key === "satellite") return map.setStyle(SAT);
  if (key === "terrain") return map.setStyle(TOPO);
  if (!vectorOk) return map.setStyle(RASTER(key === "grey"));
  if (key === "grey") { try { return map.setStyle(await greyStyle()); } catch { return map.setStyle(STYLES.dark); } }
  map.setStyle(STYLES.light);
}
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const EMPTY = { type: "FeatureCollection", features: [] };
let tripData = EMPTY, stopData = EMPTY, stopsData = EMPTY;
// спирките се зареждат само за видимата част и само отблизо
let stopsTimer = null;
map.on("moveend", () => {
  clearTimeout(stopsTimer);
  stopsTimer = setTimeout(async () => {
    if (map.getZoom() < 15) return;
    const b = map.getBounds();
    const list = await fetch(`/api/stops?bbox=${b.getWest().toFixed(4)},${b.getSouth().toFixed(4)},${b.getEast().toFixed(4)},${b.getNorth().toFixed(4)}`).then(r => r.json()).catch(() => []);
    stopsData = { type: "FeatureCollection", features: list.map(x => ({ type: "Feature", properties: { n: x.n }, geometry: { type: "Point", coordinates: [x.lon, x.lat] } })) };
    setSrc("stops", stopsData);
  }, 250);
});
map.on("mouseenter", "stops", () => (map.getCanvas().style.cursor = "pointer"));
map.on("mouseleave", "stops", () => (map.getCanvas().style.cursor = ""));
// надписите на картата на избрания език, където ги има
function setMapLabels() {
  const f = settings.lang === "en" ? ["coalesce", ["get", "name:en"], ["get", "name_int"], ["get", "name:latin"], ["get", "name"]] : ["coalesce", ["get", "name:bg"], ["get", "name"], ["get", "name_int"]];
  for (const ly of map.getStyle().layers) if (ly.type === "symbol" && map.getLayoutProperty(ly.id, "text-field")) {
    try { map.setLayoutProperty(ly.id, "text-field", f); } catch { /* */ }
  }
}
map.on("style.load", () => {
  setMapLabels();
  map.addSource("trip", { type: "geojson", data: tripData });
  map.addSource("tripStops", { type: "geojson", data: stopData });
  const line = (id, filter, paint, layout = {}) => map.addLayer({ id, type: "line", source: "trip", filter, layout: { "line-join": "round", "line-cap": "round", ...layout }, paint });
  line("trip-casing", ["in", ["get", "t"], ["literal", ["ride", "train"]]], { "line-color": css("--casing"), "line-width": ["interpolate", ["linear"], ["zoom"], 6, 6, 14, 12] });
  line("trip-ride", ["==", ["get", "t"], "ride"], { "line-color": ["get", "c"], "line-width": ["interpolate", ["linear"], ["zoom"], 6, 3.5, 14, 7.5] });
  line("trip-train", ["==", ["get", "t"], "train"], { "line-color": ["get", "c"], "line-width": ["interpolate", ["linear"], ["zoom"], 6, 3.5, 14, 7], "line-dasharray": [2, 1.2] }, { "line-cap": "butt" });
  line("trip-walk-casing", ["in", ["get", "t"], ["literal", ["walk", "gap"]]], { "line-color": css("--casing"), "line-width": 8, "line-opacity": .9 });
  line("trip-walk", ["==", ["get", "t"], "walk"], { "line-color": css("--walk"), "line-width": 4, "line-dasharray": [0, 2] });
  line("trip-gap", ["==", ["get", "t"], "gap"], { "line-color": css("--gap"), "line-width": 4, "line-dasharray": [2, 1.5] }, { "line-cap": "butt" });
  map.addSource("stops", { type: "geojson", data: stopsData });
  map.addLayer({ id: "stops", type: "circle", source: "stops", minzoom: 15, paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 15, 4, 18, 7], "circle-color": css("--card"), "circle-stroke-color": css("--accent"), "circle-stroke-width": 2.5 } });
  map.addLayer({ id: "trip-stops", type: "circle", source: "tripStops", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3.5, 14, 6.5], "circle-color": css("--card"), "circle-stroke-color": ["get", "c"], "circle-stroke-width": 3 } });
  if (cur || options[0]) drawTrip(cur || options[0], false); // цветовете на линиите според темата
});
function paintOverlay() {
  if (!map.getLayer("trip-casing")) return;
  map.setPaintProperty("trip-casing", "line-color", css("--casing"));
  map.setPaintProperty("trip-walk", "line-color", css("--walk"));
  map.setPaintProperty("trip-stops", "circle-color", css("--card"));
  if (cur || tripData.features.length) drawTrip(cur || options[0], false);
}
const setSrc = (id, d) => { const src = map.getSource(id); if (src) src.setData(d); };
const marker = (html, cls = "") => { const el = document.createElement("div"); el.className = cls; el.innerHTML = html; return el; };
const ends = { from: null, to: null };
let meMarker = null;

// плавно движение на автобуса: позицията се плъзга между две обновявания (на всяка секунда)
const busAnim = { m: null, id: null, from: null, to: null, t0: 0 };
function moveBus(lngLat, id, html) {
  if (!busAnim.m) { busAnim.m = new maplibregl.Marker({ element: marker(html, "busm-wrap") }).setLngLat(lngLat).addTo(map); busAnim.from = busAnim.to = lngLat; busAnim.id = id; return; }
  busAnim.m.getElement().innerHTML = html;
  if (busAnim.id !== id) { busAnim.from = busAnim.to = lngLat; busAnim.id = id; busAnim.m.setLngLat(lngLat); return; }
  const p = busAnim.m.getLngLat();
  busAnim.from = [p.lng, p.lat]; busAnim.to = lngLat; busAnim.t0 = performance.now();
}
function removeBus() { if (busAnim.m) busAnim.m.remove(); busAnim.m = null; busAnim.id = null; setOfficial(null); }
// истинско превозно средство по официални GPS данни (НТД), отделно от тези по телефони
let offMarker = null, trainTimer = null;
function setOfficial(pos, html) {
  if (!pos) { if (offMarker) offMarker.remove(); offMarker = null; return; }
  if (!offMarker) offMarker = new maplibregl.Marker({ element: marker(html, "offm-wrap") }).setLngLat(pos).addTo(map);
  else { offMarker.setLngLat(pos); offMarker.getElement().innerHTML = html; }
}
const offHtml = (mode, txt) => `<div class="offm">${modeIcon(mode, 34)}<em>${txt}</em><span class="gps">GPS</span></div>`;
(function tick(now) {
  if (busAnim.m && busAnim.to && busAnim.from !== busAnim.to) {
    const k = Math.min(1, (now - busAnim.t0) / 1000), e = k * (2 - k);
    busAnim.m.setLngLat([busAnim.from[0] + (busAnim.to[0] - busAnim.from[0]) * e, busAnim.from[1] + (busAnim.to[1] - busAnim.from[1]) * e]);
  }
  requestAnimationFrame(tick);
})(0);

// ---------- Откъде / Докъде ----------
const place = { from: null, to: null };
let options = [], cur = null, active = 0, es = null, live = null, watchId = null, notifyAt = null, notified = false, alarmOn = false, alarmFired = false;
// „Качих се“: пътникът помага анонимно с местоположението си, само докато е в автобуса
let lastPos = null, riding = null;
const MINE = () => ({ label: L("Моето местоположение", "My location"), sub: L("чрез GPS (не се записва)", "via GPS (never stored)"), icon: "pin", mine: true });

function bindField(which) {
  const inp = $(which), box = $(which + "Res");
  let tmr = null;
  const render = list => {
    box.innerHTML = list.map((s, i) => `<button data-i="${i}"><i>${s.icon && s.icon.startsWith("<") ? s.icon : uiIcon(s.icon || "pin", 26)}</i><span><b>${esc(subEn(s.label))}</b><small>${esc(subEn(s.sub || ""))}</small></span></button>`).join("");
    box.classList.toggle("hidden", !list.length);
    box.querySelectorAll("button").forEach(b => b.onmousedown = e => { e.preventDefault(); choose(which, list[+b.dataset.i]); });
  };
  const saved = () => {
    const out = "geolocation" in navigator ? [MINE()] : [];
    const P = me?.data.places || {};
    for (const [k, icon, name] of PLACES()) if (P[k]) out.push({ ...P[k], label: name, sub: P[k].label, icon });
    for (const r of store.get("kr-recent", []).slice(0, 4)) out.push({ ...r, icon: "recent", sub: L("скорошно", "recent") });
    return out;
  };
  inp.oninput = () => { clearTimeout(tmr); const q = inp.value.trim(); if (q.length < 2) return render(saved()); tmr = setTimeout(async () => render(await fetch(`/api/search?q=${encodeURIComponent(q)}`).then(r => r.json()).catch(() => [])), 150); };
  inp.onfocus = () => render(inp.value ? [] : saved());
  inp.onblur = () => setTimeout(() => box.classList.add("hidden"), 150);
}
function choose(which, s) {
  $(which + "Res").classList.add("hidden");
  if (s.mine) {
    $(which).value = L("Търсене на местоположение…", "Finding your location…");
    navigator.geolocation.getCurrentPosition(
      p => choose(which, { label: L("Моето местоположение", "My location"), lat: p.coords.latitude, lon: p.coords.longitude }),
      () => { $(which).value = ""; toast(L("Местоположението не е достъпно. Напишете мястото или щракнете на картата.", "Location is not available. Type a place or click on the map.")); }, { enableHighAccuracy: true, timeout: 10000 });
    return;
  }
  place[which] = { label: s.label, lat: s.lat, lon: s.lon };
  $(which).value = s.label;
  if (!s.mine && s.label !== "Моето местоположение") { const rec = store.get("kr-recent", []).filter(r => r.label !== s.label); rec.unshift(place[which]); store.set("kr-recent", rec.slice(0, 6)); }
  drawEnds();
  if (place.from && place.to) search(); else $(which === "from" ? "to" : "from").focus();
}
bindField("from"); bindField("to");
$("swap").onclick = () => { [place.from, place.to] = [place.to, place.from]; $("from").value = place.from?.label || ""; $("to").value = place.to?.label || ""; drawEnds(); if (place.from && place.to) search(); };

// щракване на картата: „Оттук“ / „Дотук“
let clickPop = null;
map.on("click", async e => {
  const { lat, lng } = e.lngLat;
  const el = marker(`<div class="cp"><small>…</small><div><button data-w="from">${L("Оттук", "From here")}</button><button data-w="to">${L("Дотук", "To here")}</button></div></div>`);
  // второ щракване някъде скрива менюто „Оттук/Дотук“, третото пак го показва
  if (clickPop) { clickPop.remove(); clickPop = null; return; }
  // щракване върху спирка: табло с всички линии оттам
  const sf = map.getLayer("stops") && map.queryRenderedFeatures(e.point, { layers: ["stops"] })[0];
  if (sf) return stopBoard(sf.geometry.coordinates, sf.properties.n);
  // отдалеч: първо приближава към мястото; отблизо: слага точката и я центрира
  const wide = innerWidth > 800, pw = document.querySelector(".panel").offsetWidth;
  const padding = wide ? { left: pw + 30, top: 0, right: 0, bottom: 0 } : { left: 0, top: 0, right: 0, bottom: Math.round(innerHeight * 0.45) };
  if (map.getZoom() < 13.5) { map.flyTo({ center: e.lngLat, zoom: 15.5, padding, duration: 900, essential: true }); return; }
  map.easeTo({ center: e.lngLat, padding, duration: 450 });
  clickPop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 8, maxWidth: "260px" }).setLngLat(e.lngLat).setDOMContent(el).addTo(map);
  const { label } = await fetch(`/api/nearest?lat=${lat}&lon=${lng}`).then(r => r.json()).catch(() => ({ label: `${lat.toFixed(5)}, ${lng.toFixed(5)}` }));
  el.querySelector("small").textContent = label;
  el.querySelectorAll("button").forEach(b => b.onclick = ev => { ev.stopPropagation(); clickPop?.remove(); clickPop = null; choose(b.dataset.w, { label, lat: +lat.toFixed(5), lon: +lng.toFixed(5) }); });
});

function drawEnds() {
  for (const [k, cls, l] of [["from", "a", L("А", "A")], ["to", "b", L("Б", "B")]]) {
    if (ends[k]) { ends[k].remove(); ends[k] = null; }
    const p = place[k];
    if (p) ends[k] = new maplibregl.Marker({ element: marker(`<div class="pin ${cls}"><span>${l}</span></div>`), anchor: "bottom" }).setLngLat([p.lon, p.lat]).addTo(map);
  }
  const pts = ["from", "to"].filter(k => place[k]).map(k => [place[k].lat, place[k].lon]);
  if (pts.length === 1) map.flyTo({ center: [pts[0][1], pts[0][0]], zoom: 12, duration: 700, essential: true });
  if (pts.length === 2 && !cur) fit(pts);
}
// pts: [[lat, lon], ...]
function fit(pts) {
  if (!pts.length) return;
  const b = new maplibregl.LngLatBounds();
  for (const [lat, lon] of pts) b.extend([lon, lat]);
  const wide = innerWidth > 800, pw = document.querySelector(".panel").offsetWidth;
  map.fitBounds(b, { padding: wide ? { left: pw + 50, top: 80, right: 60, bottom: 50 } : { left: 30, top: 70, right: 30, bottom: Math.round(innerHeight * 0.62) + 20 }, duration: 800, maxZoom: 15, essential: true });
}

// ---------- Бързи бутони (дом, работа, училище) ----------
function renderQuick() {
  const P = me?.data.places || {};
  const items = PLACES().filter(([k]) => P[k]);
  $("quick").innerHTML = items.map(([k, i, n]) => `<button data-k="${k}">${i} ${n}</button>`).join("") + (me?.data.routes?.length ? `<button data-r="1">${uiIcon("star")} ${L("Запазени", "Saved")}</button>` : "");
  $("quick").classList.toggle("hidden", !$("quick").innerHTML);
  $("quick").querySelectorAll("[data-k]").forEach(b => b.onclick = () => choose(place.from ? "to" : "from", { ...P[b.dataset.k], label: b.textContent.slice(2).trim() + ": " + P[b.dataset.k].label }));
  const r = $("quick").querySelector("[data-r]"); if (r) r.onclick = () => openProfile("routes");
}

// ---------- Кога: сега, тръгване в или пристигане до ----------
let when = { mode: "now", at: "" };
const PREFS = () => [["lesswalk", L("По-малко ходене", "Less walking")], ["notransfer", L("Без прекачване", "No transfers")], ["notrain", L("Без влак", "No train")], ["access", L("Достъпност (количка)", "Wheelchair access")]];
const prefs = () => new Set(settings.prefs || []);
const pad = n => String(n).padStart(2, "0");
const sofiaNowDate = () => new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Sofia" }));
const fmtAt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const baseDate = () => when.mode === "now" ? sofiaNowDate() : new Date(when.at);
function atFromSec(sec) { const d = baseDate(); d.setHours(0, 0, 0, 0); d.setSeconds(sec); return fmtAt(d); }
function shiftTime(min) { const d = baseDate(); d.setMinutes(d.getMinutes() + min); setWhen(when.mode === "arr" ? "arr" : "dep", fmtAt(d)); }
function whenLabel() {
  if (when.mode === "now") return L("Тръгване: сега", "Leave now");
  const d = new Date(when.at), today = sofiaNowDate(), tm = new Date(today); tm.setDate(today.getDate() + 1);
  const day = d.toDateString() === today.toDateString() ? "" : d.toDateString() === tm.toDateString() ? L("утре ", "tomorrow ") : `${pad(d.getDate())}.${pad(d.getMonth() + 1)} `;
  return `${when.mode === "arr" ? L("Пристигане до", "Arrive by") : L("Тръгване в", "Leave at")} ${day}${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function setWhen(mode, at) {
  when = { mode, at: at || when.at || fmtAt(sofiaNowDate()) };
  renderWhen();
  if (place.from && place.to) search();
}
function renderWhen() {
  const np = prefs().size;
  $("whenBtn").innerHTML = `${uiIcon("recent", 18)} ${whenLabel()}${np ? ` · ${np} ${np === 1 ? L("предпочитание", "preference") : L("предпочитания", "preferences")}` : ""} <span class="caret">▾</span>`;
  $("whenBtn").classList.toggle("set", when.mode !== "now" || np > 0);
}
function openWhen() {
  const box = $("whenBox");
  if (!box.classList.contains("hidden")) return box.classList.add("hidden");
  let mode = when.mode;
  const pf = prefs();
  const at = when.at || fmtAt(sofiaNowDate());
  const draw = () => {
    box.innerHTML = `<div class="seg">${[["now", L("Сега", "Now")], ["dep", L("Тръгване в", "Leave at")], ["arr", L("Пристигане до", "Arrive by")]].map(([v, n]) => `<button data-m="${v}" class="${mode === v ? "on" : ""}">${n}</button>`).join("")}</div>
      ${mode === "now" ? "" : `<input type="datetime-local" id="whenAt" value="${at}">`}
      <h5>${L("Предпочитания", "Preferences")}</h5>
      <div class="prefs">${PREFS().map(([v, n]) => `<label class="pref"><input type="checkbox" data-p="${v}" ${pf.has(v) ? "checked" : ""}> ${n}</label>`).join("")}</div>
      <div class="row"><button class="btn" id="whenOk">${L("Готово", "Done")}</button></div>`;
    box.querySelectorAll("[data-p]").forEach(c => c.onchange = () => { c.checked ? pf.add(c.dataset.p) : pf.delete(c.dataset.p); });
    box.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { mode = b.dataset.m; draw(); });
    $("whenOk").onclick = () => { box.classList.add("hidden"); settings.prefs = [...pf]; saveSettings(); setWhen(mode, mode === "now" ? "" : $("whenAt").value || at); };
  };
  draw(); box.classList.remove("hidden");
}
$("whenBtn").onclick = openWhen;

// ---------- Споделено пътуване на живо ----------
// Приятелят вижда етапа на пътуването и кога пристигаш. Местоположението ти НЕ се изпраща.
let shareId = null, shareTimer = null;
const simplify = g => { const k = Math.max(1, Math.ceil(g.length / 120)); return g.filter((_, i) => i % k === 0 || i === g.length - 1); };
function shareStatus() {
  if (!cur) return "";
  const l = cur.legs[active];
  if (active < 0 || !l) return L("Пристигна.", "Arrived.");
  const name = l.type === "train" ? (l.ref || L("влак", "train")) : (l.ref || shortName(l.name));
  return L(`Чака или пътува с ${name}, слиза на „${l.alight.name}“.`, `Waiting for or riding ${name}, getting off at „${l.alight.name}“.`);
}
async function startShare() {
  if (!cur) return;
  const legs = cur.legs.map(l => ({ type: l.type, ref: l.ref || "", name: l.name || "", kind: l.kind || "", board: l.board && { name: l.board.name, lat: l.board.lat, lon: l.board.lon }, alight: l.alight && { name: l.alight.name, lat: l.alight.lat, lon: l.alight.lon }, to: l.to && { name: l.to.name }, geom: simplify(l.geom || []) }));
  const r = await fetch("/api/share", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: `${place.from.label} → ${place.to.label}`, legs, active, eta: cur.arrive || null, status: shareStatus(), lang: settings.lang }) }).then(x => x.json());
  shareId = r.id;
  const link = `${location.origin}/#s=${shareId}`;
  try { await navigator.clipboard.writeText(link); toast(L("Връзката е копирана. Изпрати я на приятел.", "Link copied. Send it to a friend.")); } catch { toast(link); }
  shareTimer = setInterval(pushShare, 60000);
  renderTrip();
}
function pushShare() { if (shareId) fetch(`/api/share/${shareId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active, eta: cur?.arrive || null, status: shareStatus() }) }).catch(() => {}); }
function stopShare() { if (shareId) fetch(`/api/share/${shareId}`, { method: "DELETE" }).catch(() => {}); clearInterval(shareTimer); shareId = null; if (cur) renderTrip(); }
// изглед за приятеля: само за четене
async function viewShare(id) {
  document.body.classList.add("watching");
  const load = async () => {
    const d = await fetch(`/api/share/${id}`).then(r => r.json()).catch(() => ({ error: "x" }));
    if (d.error) { clearInterval(t); $("content").innerHTML = `<div class="note">${L("Това споделяне вече не е активно.", "This share is no longer active.")}</div>`; return; }
    if (!tripData.features?.length) { drawTrip(d, true); }
    const steps = d.legs.filter(l => l.type === "ride" || l.type === "train");
    $("content").innerHTML = `<div class="watch"><div class="demo-tag real">${L("СПОДЕЛЕНО ПЪТУВАНЕ", "SHARED TRIP")}</div><h3>${esc(d.title)}</h3>
      <div class="big">${d.active < 0 ? L("Пристигна", "Arrived") : d.eta ? L(`Пристига около ${d.eta}`, `Arrives around ${d.eta}`) : ""}</div>
      <p>${esc(d.status || "")}</p>
      <ol class="wsteps">${steps.map(l => { const i = d.legs.indexOf(l); return `<li class="${d.active < 0 || i < d.active ? "done" : i === d.active ? "now" : ""}">${esc(l.ref || shortName(l.name))} · ${esc(l.board?.name || "")} → ${esc(l.alight?.name || "")}</li>`; }).join("")}</ol>
      <small class="hint">${L("Виждаш само етапа на пътуването, не точното местоположение. Обновява се на всеки 15 секунди.", "You only see the stage of the trip, not the exact location. Updates every 15 seconds.")}</small></div>`;
  };
  const t = setInterval(load, 15000);
  load();
}

// ---------- Табло на спирка ----------
async function stopBoard([lon, lat], name) {
  const el = document.createElement("div");
  el.className = "sboard";
  el.innerHTML = `<b>${esc(name)}</b><div class="hint"><span class="spin"></span></div>`;
  clickPop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10, maxWidth: "320px" }).setLngLat([lon, lat]).setDOMContent(el).addTo(map);
  const b = await fetch(`/api/stopboard?lat=${lat}&lon=${lon}`).then(r => r.json()).catch(() => null);
  const rows = (b?.list || []).slice(0, 12).map(x => `<div class="srow"><span class="sl" style="${x.color ? `background:${x.color}` : ""}">${esc(x.line)}</span><span class="sh">${esc(x.head || "")}</span><span class="sm">${x.mins <= 0 ? L("сега", "now") : `${x.mins} ${L("мин", "min")}`}${x.delayMin >= 1 ? ` <i class="late">+${x.delayMin}</i>` : ""}</span></div>`).join("");
  el.innerHTML = `<b>${esc(b?.stop || name)}</b>
    <div class="board srows">${rows || `<div class="hint">${L("Няма курсове в следващия час и половина.", "No departures in the next 90 minutes.")}</div>`}</div>
    <div class="hint">${b?.source ? `${L("Разписание", "Timetable")}: ${esc(b.source)}${b.live ? " · " + L("със закъсненията на живо", "with live delays") : ""}` : L("Ориентировъчно: за тази спирка няма официално разписание.", "Estimated: there is no official timetable for this stop.")}</div>
    <div class="cp"><div><button data-w="from">${L("Оттук", "From here")}</button><button data-w="to">${L("Дотук", "To here")}</button></div></div>`;
  el.querySelectorAll("button").forEach(bt => bt.onclick = ev => { ev.stopPropagation(); clickPop?.remove(); clickPop = null; choose(bt.dataset.w, { label: b?.stop || name, lat, lon }); });
}

// ---------- Пеша по улиците ----------
// Обикновено сървърът вече е намерил пътя по улиците. Ако не е (стар сървър или няма връзка оттам),
// браузърът пита същата пешеходна услуга на OpenStreetMap и пренарисува линията.
const walkCache = new Map();
async function fixWalks(list) {
  const jobs = [];
  for (const o of list) for (const l of o.legs) {
    const car = l.type === "gap";
    if ((l.type !== "walk" && !car) || l.streets || l.roads || l.m < 40 || l.geom.length < 2) continue;
    const a = l.geom[0], b = l.geom[l.geom.length - 1], key = `${car ? "car" : "foot"}/route/v1/driving/${a[0].toFixed(5)},${a[1].toFixed(5)};${b[0].toFixed(5)},${b[1].toFixed(5)}`;
    jobs.push((walkCache.get(key) || (walkCache.set(key, fetch(`https://routing.openstreetmap.de/routed-${key}?overview=full&geometries=geojson`).then(r => r.json()).catch(() => null)), walkCache.get(key))).then(j => {
      const rt = j?.routes?.[0]; if (!rt || rt.distance > l.m * (car ? 4 : 3) + (car ? 2000 : 300)) return;
      const old = l.mins;
      l.geom = [a, ...rt.geometry.coordinates, b]; l.m = Math.round(rt.distance);
      l.mins = car ? Math.max(1, Math.round(rt.duration * 1.1 / 60)) : Math.max(1, Math.round(rt.distance / 1.2 / 60));
      car ? (l.roads = true) : (l.streets = true); o.mins += l.mins - old;
    }));
  }
  if (!jobs.length) return;
  await Promise.all(jobs);
  if (cur && list.includes(cur)) { drawTrip(cur, false); renderTrip(); }
  else if (options === list && place.from && place.to && !cur) { const sel = document.querySelector(".opt.sel"); drawTrip(options[sel ? +sel.dataset.i : 0], false); }
}

// ---------- Търсене ----------
async function search() {
  stopTrip();
  $("content").innerHTML = `<div class="loading"><span class="spin"></span> ${L("Търсене на маршрут…", "Finding a route…")}</div>`;
  const q = p => `${p.lat.toFixed(5)},${p.lon.toFixed(5)},400`;
  const tq = (when.mode === "now" ? "" : `&at=${when.at}&mode=${when.mode}`) + (prefs().size ? `&pref=${[...prefs()].join(",")}` : "");
  options = await fetch(`/api/plan?from=${q(place.from)}&to=${q(place.to)}&fl=${encodeURIComponent(place.from.label)}&tl=${encodeURIComponent(place.to.label)}${tq}`).then(r => r.json()).catch(() => ({ error: L("Няма връзка със сървъра. Проверете интернета и опитайте пак.", "No connection to the server. Check your internet and try again.") }));
  history.replaceState(null, "", `#${encodeURIComponent(JSON.stringify([place.from, place.to]))}`);
  if (options.error) return ($("content").innerHTML = `<div class="note">${esc(options.error)}</div>`);
  fixWalks(options);
  const saveBtn = me ? `<button class="link" id="saveRoute">${uiIcon("starOff", 18)} ${L("Запази маршрута", "Save route")}</button>` : "";
  $("content").innerHTML = `<div class="res-head"><span>${options.length} ${options.length === 1 ? L("вариант", "option") : L("варианта", "options")}${when.mode !== "now" ? ` · ${whenLabel()}` : ""}</span>${saveBtn}</div>` + options.map((o, i) => `
    <button class="opt" data-i="${i}">
      <div class="opt-top"><b>${fmtMin(o.mins)}</b>${o.arrive ? `<em class="when">${o.leaveNext ? L("утре ", "tomorrow ") : ""}${o.leave || o.depart} → ${o.arriveNext && !o.leaveNext ? L("утре ", "tomorrow ") : ""}${o.arrive}</em>` : ""}<span>${o.transfers ? `${o.transfers} ${o.transfers === 1 ? L("прекачване", "transfer") : L("прекачвания", "transfers")}` : L("без прекачване", "direct")}</span></div>
      <div class="chips">${o.legs.map(chip).join("<i>›</i>")}</div>
      ${strip(o)}
      ${o.gapKm ? `<div class="warn">${uiIcon("warn", 16)} ${o.gapKm} ${L("км без обществен транспорт", "km without public transport")}</div>` : ""}
    </button>`).join("");
  $("content").insertAdjacentHTML("beforeend", `<div class="pager"><button class="btn ghost" id="earlier">← ${L("По-рано", "Earlier")}</button><button class="btn ghost" id="later">${L("Следващ курс", "Next departure")} →</button></div>`);
  $("earlier").onclick = () => shiftTime(-30);
  $("later").onclick = () => { const f = options.map(o => o.firstDep).filter(x => x != null); f.length ? setWhen("dep", atFromSec(Math.min(...f) + 60)) : shiftTime(20); };
  $("content").querySelectorAll(".opt").forEach(b => b.onclick = () => openTrip(options[+b.dataset.i]));
  const sb = $("saveRoute"); if (sb) sb.onclick = saveRoute;
  if (options[0]) drawTrip(options[0], true); else clearTrip();
}
const shortName = n => String(n || "").replace(/^(Автобус|Тролейбус|Трамвай)\s+\S+:?\s*/i, "").replace(/^Метролиния\s+/i, "").replace(/\s*\(след .*?\)$/, "") || n;
function chip(l) {
  if (l.type === "walk") return `<span class="c dark">${modeIcon("walk", 20)}${l.mins}′</span>`;
  if (l.type === "gap") return `<span class="c dark">${modeIcon("car", 20)}${fmtDist(l.m)}</span>`;
  const m = modeOf(l);
  return `<span class="c ride" style="--mc:${MODES[m].color}">${modeIcon(m, 20)}${esc(l.type === "train" ? (l.timetable ? l.timetable.trains[0].train + (l.timetable.trains.length > 1 ? ` +${l.timetable.trains.length - 1}` : "") : L("влак", "train")) : l.ref || shortName(l.name).slice(0, 18))}</span>`;
}
// лента на пътуването: всяка част е толкова дълга, колкото време отнема
function strip(o) {
  const parts = o.legs.map(l => ({ m: Math.max(1, l.mins + (l.timetable ? Math.max(0, l.timetable.waitMin) : 0)), c: l.type === "walk" || l.type === "gap" ? "var(--strip-walk)" : MODES[modeOf(l)].color, gap: l.type === "gap" }));
  const tot = parts.reduce((a, p) => a + p.m, 0);
  return `<div class="strip">${parts.map(p => `<span style="flex:${p.m / tot};background:${p.c}"${p.gap ? ' class="g"' : ""}></span>`).join("")}</div>`;
}
// табло с часовете на влаковете (както на гарата)
function trainBoard(tt) {
  return `<div class="board">${tt.trains.map(t => `<div class="brow"><span class="bt">${t.dep}</span><span class="bn">${esc(t.train)}</span><span class="bd">${esc(t.from)} → ${esc(t.to)}</span><span class="bt">${t.arr}</span>${lateTag(t.delayMin)}</div>`).join("")}</div>`;
}
const lateTag = m => m == null ? "" : m >= 1 ? `<span class="late">+${m} ${L("мин", "min")}</span>` : `<span class="ontime">${L("навреме", "on time")}</span>`;
// табло с часовете на автобуса по разписание
function busBoard(sc) {
  return `<div class="board">${sc.deps.map((d, i) => `<div class="brow bus"><span class="bt">${d.next ? L("утре ", "tmrw ") : ""}${d.dep}</span><span class="bd">${i === 0 ? L("следващ", "next") : L("после", "then")}${d.head ? " · " + L("към", "to") + " " + esc(d.head) : ""}</span><span class="bt">${d.arr}</span></div>`).join("")}<div class="bsrc">${L("разписание", "timetable")}: ${esc(sc.source)}</div></div>`;
}
const minsUntil = hhmm => { const [h, m] = hhmm.split(":").map(Number); const n = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/Sofia" })); let d = h * 60 + m - (n.getHours() * 60 + n.getMinutes()); if (d < -60) d += 1440; return d; };

// ---------- Рисуване на маршрута ----------
function drawTrip(o, preview = false) {
  if (!o) return;
  const blue = [css("--line1"), css("--line2")];
  const lines = [], stops = [], pts = [];
  let k = 0;
  for (const l of o.legs) {
    pts.push(...l.geom.map(([lon, lat]) => [lat, lon]));
    const c = l.type === "ride" || l.type === "train" ? blue[k++ % 2] : null;
    lines.push({ type: "Feature", properties: { t: l.type, c }, geometry: { type: "LineString", coordinates: l.geom } });
    if (c) for (const s of [l.board, l.alight]) stops.push({ type: "Feature", properties: { c, n: s.name }, geometry: { type: "Point", coordinates: [s.lon, s.lat] } });
  }
  tripData = { type: "FeatureCollection", features: lines }; stopData = { type: "FeatureCollection", features: stops };
  setSrc("trip", tripData); setSrc("tripStops", stopData);
  if (preview) fit(pts.length ? pts : [[place.from.lat, place.from.lon], [place.to.lat, place.to.lon]]);
}
function clearTrip() { tripData = EMPTY; stopData = EMPTY; setSrc("trip", EMPTY); setSrc("tripStops", EMPTY); }

// ---------- Избран маршрут ----------
const transitIdx = o => o.legs.map((l, i) => (l.type === "ride" || l.type === "train") ? i : -1).filter(i => i >= 0);
function openTrip(o) {
  cur = o;
  active = transitIdx(o)[0] ?? -1;
  drawTrip(o, false);
  fit(o.legs.flatMap(l => l.geom.map(([lon, lat]) => [lat, lon])));
  renderTrip();
  startLive();
  // следим местоположението (само в браузъра), за да сменим автобуса при прекачването
  if ("geolocation" in navigator && watchId == null) watchId = navigator.geolocation.watchPosition(onPos, () => {}, { enableHighAccuracy: true, maximumAge: 15000 });
}
function stopTrip() {
  alarmOn = false; alarmFired = false; if (riding) { clearInterval(riding.timer); riding = null; }
  cur = null; active = -1; removeBus(); clearTrip(); if (meMarker) { meMarker.remove(); meMarker = null; }
  if (es) es.close(); es = null; live = null;
  if (watchId != null) navigator.geolocation.clearWatch(watchId); watchId = null;
  notifyAt = null;
}
function onPos(p) {
  const { latitude: lat, longitude: lon } = p.coords;
  lastPos = { lat, lon, acc: p.coords.accuracy, t: Date.now() };
  if (!meMarker) meMarker = new maplibregl.Marker({ element: marker("", "me-dot") }).setLngLat([lon, lat]).addTo(map);
  else meMarker.setLngLat([lon, lat]);
  if (!cur || active < 0) return;
  const l = cur.legs[active];
  const d = Math.hypot((l.alight.lat - lat) * 110540, (l.alight.lon - lon) * 81800);
  // будилник: за градски линии около 600 м преди спирката, за влак и извънградски около 2 км
  const near = l.type === "train" || !/градска|трамвай|тролейбус|метро/.test(l.kind || "") ? 2000 : 600;
  if (alarmOn && !alarmFired && d < near && d >= 150) { alarmFired = true; wakeUp(l); }
  if (d < 150) nextLeg(true);
}
// ---------- Качих се: анонимни точки към алгоритъма ----------
function rideText() {
  const r = riding?.res;
  if (!r) return L("Свързване… изпращаме първите анонимни точки.", "Connecting… sending the first anonymous points.");
  if (r.rejected) return L(`Точката не е приета (${r.rejected}). Опитваме отново.`, `Point not accepted (${r.rejected}). Retrying.`);
  if (!r.group) return L("Търсим линията по пътя ти…", "Finding your line from your path…");
  const kind = r.kind === "bus" ? L("Автобусът е потвърден", "Bus confirmed") : r.kind === "notbus" ? L("Не прилича на автобус (подминава спирки)", "Does not look like a bus (skips stops)") : L("Проверява се дали е автобус…", "Checking if it is a bus…");
  return `<b>${kind}</b> · ${L(`${r.phones} телефона в групата`, `${r.phones} phones in the group`)} · ${L("увереност", "confidence")} ${r.confidence}%${r.speedKmh ? ` · ${r.speedKmh} ${L("км/ч", "km/h")}` : ""}<br><small>${L("Анонимен номер, сменя се при всяко пътуване. Не се свързва с профила ти.", "Anonymous ID, new for every trip. Never linked to your profile.")}</small>`;
}
function startRiding(l) {
  if (!("geolocation" in navigator) || !window.isSecureContext) return toast(L("За това е нужен GPS и защитена връзка (https).", "This needs GPS and a secure (https) connection."));
  riding = { device: Math.random().toString(36).slice(2, 12), line: l.route, res: null };
  if (watchId == null) watchId = navigator.geolocation.watchPosition(onPos, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
  const send = async () => {
    if (!riding || !lastPos || Date.now() - lastPos.t > 30000) return;
    try { riding.res = await fetch("/api/ping", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device: riding.device, lat: lastPos.lat, lon: lastPos.lon, acc: lastPos.acc, line: riding.line }) }).then(r => r.json()); } catch { /* без връзка */ }
    const st = $("rideStat"); if (st) st.innerHTML = rideText();
  };
  riding.timer = setInterval(send, 5000); send();
  renderTrip();
}
function stopRiding() { if (riding) clearInterval(riding.timer); riding = null; if (cur) renderTrip(); }

// будилникът: вибрация, звук и голямо съобщение на екрана
function wakeUp(l) {
  try { navigator.vibrate?.([500, 200, 500, 200, 900]); } catch { /* */ }
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    [0, .35, .7].forEach(t => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ac.destination); g.gain.setValueAtTime(.25, ac.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + t + .3); o.start(ac.currentTime + t); o.stop(ac.currentTime + t + .3); });
  } catch { /* */ }
  try { if (Notification.permission === "granted") new Notification(L("Наближаваш спирката", "Your stop is coming up"), { body: L(`Слизаш на „${l.alight.name}“`, `Get off at „${l.alight.name}“`), requireInteraction: true }); } catch { /* */ }
  const w = document.createElement("div");
  w.className = "wake";
  w.innerHTML = `<div class="wake-box">${uiIcon("bell", 54, "#d62828")}<h2>${L("Наближаваш", "Almost there")}</h2><p>${L("Слизаш на", "Get off at")}<br><b>${esc(l.alight.name)}</b></p><button class="btn">${L("Добре", "OK")}</button></div>`;
  w.querySelector("button").onclick = () => w.remove();
  document.body.appendChild(w);
}
function nextLeg(auto = false) {
  alarmFired = false; if (riding) { clearInterval(riding.timer); riding = null; }
  setTimeout(pushShare, 50);
  const t = transitIdx(cur);
  const i = t.indexOf(active);
  if (i < 0 || i === t.length - 1) { active = -1; toast(L("Пристигнахте! Приятен ден.", "You have arrived. Have a nice day!")); }
  else { active = t[i + 1]; if (auto) toast(L("Стигнахте до прекачването. Показва се следващият автобус.", "You reached the transfer. Showing the next vehicle.")); }
  notified = false;
  renderTrip(); startLive();
}

function renderTrip() {
  const o = cur;
  const step = (icon, html, cls = "") => `<div class="step ${cls}"><div class="ico">${icon}</div><div class="txt">${html}</div></div>`;
  let html = `<div class="trip-head"><button class="link" id="back">← ${L("Варианти", "Options")}</button><span>${o.arrive ? `${L("пристигане", "arrive")} ${o.arriveNext ? L("утре ", "tomorrow ") : ""}${o.arrive} · ` : ""}${fmtMin(o.mins)} · ${o.transfers} ${L("прекачв.", "transf.")}</span></div>`;
  o.legs.forEach((l, i) => {
    const isActive = i === active, done = active >= 0 ? i < active && (l.type === "ride" || l.type === "train") : active === -1 && transitIdx(o).length && i <= transitIdx(o).slice(-1)[0];
    if (l.type === "walk") html += step(modeIcon("walk", 34), L(`Пеша ${fmtDist(l.m)} (${l.mins} мин) до <b>${esc(l.to.name)}</b>`, `Walk ${fmtDist(l.m)} (${l.mins} min) to <b>${esc(l.to.name)}</b>`), "walk");
    else if (l.type === "gap") html += step(modeIcon("car", 34), L(`<b>Без обществен транспорт: ${fmtDist(l.m)}</b><br><span class="hint">Около ${fmtMin(l.mins)} с такси или кола до <b>${esc(l.to.name)}</b>. За този участък няма публични данни за линия.</span>`, `<b>No public transport: ${fmtDist(l.m)}</b><br><span class="hint">About ${fmtMin(l.mins)} by taxi or car to <b>${esc(l.to.name)}</b>. There is no public data about a line here.</span>`), "gap");
    else {
      const name = l.type === "train" ? (l.timetable ? `${L("Влак", "Train")} ${l.timetable.trains.map(t => t.train).join(" + ")}` : l.name) : shortName(l.name);
      html += step(modeIcon(modeOf(l), 34), `
        <div class="leg-name">${l.ref && l.type !== "train" ? `<em style="background:${MODES[modeOf(l)].color}">${esc(l.ref)}</em>` : ""}<b>${esc(name)}</b>${done ? ` <span class="done">✓ ${L("взет", "done")}</span>` : ""}</div>
        <div class="hint">${l.type === "train" ? (l.timetable ? L("БДЖ · по разписание", "BDZ · scheduled") : L("влак (БДЖ) · няма влак в следващите 24 ч по разписание", "train (BDZ) · no scheduled train in the next 24 h")) : esc(kindName(l.kind))}${l.network ? " · " + esc(l.network) : ""}</div>
        ${l.type === "ride" && /извънградска|международна/.test(l.kind || "") ? `<div class="prov small">${uiIcon("village", 18)} ${l.schedule ? L("Междуградска линия с официално разписание. Пътниците в автобуса могат да покажат дали закъснява.", "Intercity line with an official timetable. Passengers on board can show if it is late.") : L("Междуградска линия без разписание в интернет. Ако си в автобуса, натисни „Качих се“: така хората по спирките ще видят кога идва.", "Intercity line with no timetable online. If you are on board, press “I'm on board”: people at the stops will see when it is coming.")}</div>` : ""}
        ${l.type === "train" && l.timetable ? trainBoard(l.timetable) : ""}${l.type === "ride" && l.schedule && !isActive ? busBoard(l.schedule) : ""}${l.type === "ride" && prefs().has("access") ? `<div class="hint">${l.schedule?.access === "yes" ? L("♿ курс с достъп за инвалидна количка", "♿ wheelchair accessible trip") : L("Няма данни дали превозното средство е достъпно за количка.", "No data on wheelchair access for this vehicle.")}</div>` : ""}
        ${isActive ? `<div class="livebox" id="livebox">${l.type === "train" ? trainLive(l) : `<span class="spin"></span> ${L("Търсене на автобуса на живо…", "Looking for the vehicle live…")}`}</div>
          <div class="row">${transitIdx(o).length > 1 && active !== transitIdx(o).slice(-1)[0] ? `<button class="btn" id="nextBtn">${L("Слязох, следващото →", "Got off, next →")}</button>` : `<button class="btn" id="nextBtn">${L("Пристигнах ✓", "Arrived ✓")}</button>`}${l.type === "ride" && when.mode === "now" ? `<button class="btn ghost${riding ? " on" : ""}" id="rideBtn" title="${L("Телефонът ти изпраща анонимни точки, докато си в автобуса. Така другите виждат къде е автобусът.", "Your phone sends anonymous points while you are on board, so others can see where the bus is.")}">${uiIcon("phone", 18, riding ? "#1f7a3a" : undefined)} ${riding ? L("Споделяш анонимно · спри", "Sharing anonymously · stop") : L("Качих се · помогни на другите", "I'm on board · help others")}</button>` : ""}<button class="btn ghost${alarmOn ? " on" : ""}" id="alarmBtn" title="${L("Телефонът вибрира и звъни, когато наближите спирката за слизане", "The phone vibrates and rings when you get close to your stop")}">${uiIcon("bell", 18, alarmOn ? "#d62828" : undefined)} ${alarmOn ? L("Ще те събудя", "Alarm on") : L("Събуди ме преди слизане", "Wake me before my stop")}</button>${l.type === "ride" && "Notification" in window ? `<button class="btn ghost" id="notifyBtn">${uiIcon("bell", 18)} ${L("3 мин преди", "3 min before")}</button>` : ""}</div>` : ""}
        <div class="leg-meta">${L("Качване", "Board")}: <b>${esc(l.board.name)}</b> · ${L("Слизане", "Get off")}: <b>${esc(l.alight.name)}</b><br>${l.stops} ${l.stops === 1 ? L("спирка", "stop") : L("спирки", "stops")} · ${l.km} ${L("км", "km")} · ${fmtMin(l.mins)}</div>
        <details><summary>${L("Спирки", "Stops")}</summary><ol>${l.stopList.map(s => `<li>${esc(s)}</li>`).join("")}</ol></details>`, `ride${isActive ? " active" : ""}${done ? " done" : ""}`);
    }
  });
  html += step(uiIcon("flag", 30), `<b>${esc(place.to.label)}</b>`, "end");
  html += `<div class="row share"><button class="btn ghost${shareId ? " on" : ""}" id="liveShareBtn">${uiIcon("user", 18)} ${shareId ? L("Споделяш на живо", "Sharing live") : L("Сподели пътуването на живо", "Share trip live")}</button><button class="btn ghost" id="shareBtn">${uiIcon("link", 18)} ${L("Сподели маршрута", "Share route")}</button>${me ? `<button class="btn ghost" id="saveRoute2">${uiIcon("starOff", 18)} ${L("Запази", "Save")}</button>` : ""}</div>`;
  $("content").innerHTML = html;
  $("back").onclick = () => { stopTrip(); search(); };
  const nb = $("nextBtn"); if (nb) nb.onclick = () => nextLeg();
  const rb = $("rideBtn"); if (rb) rb.onclick = () => riding ? stopRiding() : startRiding(cur.legs[active]);
  if (riding && $("livebox")) $("livebox").insertAdjacentHTML("afterend", `<div class="ridestat" id="rideStat">${rideText()}</div>`);
  const ab = $("alarmBtn"); if (ab) ab.onclick = async () => {
    alarmOn = !alarmOn; alarmFired = false;
    if (alarmOn) { try { if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission(); } catch { /* */ } toast(L("Ще вибрирам и звъня, когато наближиш спирката за слизане. Остави екрана включен.", "I will vibrate and ring when you get close to your stop. Keep the screen on.")); }
    renderTrip();
  };
  const nt = $("notifyBtn"); if (nt) nt.onclick = async () => { if ((await Notification.requestPermission()) === "granted") { notifyAt = 3; notified = false; toast(L("Ще ви известим 3 минути преди автобуса.", "We will notify you 3 minutes before the vehicle arrives.")); } };
  $("shareBtn").onclick = async () => { try { await navigator.clipboard.writeText(location.href); toast(L("Връзката е копирана.", "Link copied.")); } catch { toast(location.href); } };
  const s2 = $("saveRoute2"); if (s2) s2.onclick = saveRoute;
  $("liveShareBtn").onclick = () => shareId ? stopShare() : startShare();
  document.querySelector(".step.active")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function trainLive(l) {
  const tt = l.timetable;
  if (!tt) return L("<b>Влак</b><br><small>Няма влак по разписание за тази отсечка в следващите 24 часа. Проверете bdz.bg.</small>", "<b>Train</b><br><small>No scheduled train on this section in the next 24 hours. Check bdz.bg.</small>");
  const m = when.mode === "now" ? minsUntil(tt.dep) + (tt.trains[0].delayMin || 0) : 999;
  return `<div class="big">${m <= 0 ? L("Тръгва сега", "Leaving now") : m < 60 ? L(`Тръгва след ${m} мин`, `Leaves in ${m} min`) : L(`Тръгва в ${tt.dep}`, `Leaves at ${tt.dep}`)}</div>
    <div>${esc(tt.trains[0].train)} ${L("от", "from")} „${esc(tt.trains[0].from)}“ · ${L("пристига", "arrives")} ${tt.arr} ${lateTag(tt.trains[0].delayMin)}</div>
    <small>${tt.live ? L("По разписанието на БДЖ, със закъсненията на живо от Националната точка за достъп.", "BDZ timetable, with live delays from the National Access Point.") : L("По разписанието на БДЖ.", "From the BDZ timetable.")}</small>`;
}
// Заетост: колко е пълен автобусът. Приемаме, че приложението го ползва около 1 от 4 пътници.
// Капацитет: около 90 души за градски, 50 за извънградски.
function crowd(phones, kind) {
  const people = phones * 4, cap = /градска|трамвай|тролейбус|метро/.test(kind || "") ? 90 : 50, r = people / cap;
  const [lvl, bg, en] = r < .35 ? [1, "почти празен", "nearly empty"] : r < .7 ? [2, "има места", "seats available"] : r < 1 ? [3, "пълен", "full"] : [4, "претъпкан", "packed"];
  return `<div class="crowd l${lvl}" title="${L("оценка по броя телефони", "estimate from the number of phones")}"><span class="cb">${[1, 2, 3, 4].map(i => `<i class="${i <= lvl ? "on" : ""}"></i>`).join("")}</span>${L("Заетост", "Crowding")}: <b>${L(bg, en)}</b> <span class="sub">(${L("≈", "≈")}${people} ${L("души", "people")}, ${L("оценка", "estimate")})</span></div>`;
}
// ---------- На живо: само за автобуса, на който трябва да се качите сега ----------
function startLive() {
  if (es) es.close(); es = null; removeBus();
  clearInterval(trainTimer); trainTimer = null;
  if (!cur || active < 0) return;
  const l = cur.legs[active];
  if (l.type === "train" && when.mode === "now" && l.timetable?.trains[0]?.trip) {
    const t0 = l.timetable.trains[0];
    const poll = async () => { const v = await fetch(`/api/vehicle?feed=${t0.feed}&trip=${encodeURIComponent(t0.trip)}`).then(r => r.json()).catch(() => ({})); if (v.lat) setOfficial([v.lon, v.lat], offHtml("train", t0.number)); else setOfficial(null); };
    poll(); trainTimer = setInterval(poll, 20000);
    return;
  }
  if (when.mode !== "now" && l.type === "ride") {
    // планирано пътуване: без „на живо“, само часовете
    const box = $("livebox"); if (!box) return;
    box.className = "livebox est";
    box.innerHTML = l.schedule ? `<div class="big">${L("Тръгва в", "Leaves at")} ${l.schedule.deps[0].dep}</div><div>${L("По разписание", "Scheduled")}${l.schedule.deps.length > 1 ? ` · ${L("следващи", "then")} ${l.schedule.deps.slice(1).map(d => d.dep).join(", ")}` : ""}</div><small>${esc(l.schedule.source)}</small>`
      : `<div class="big">${L("Ориентировъчно", "Estimated")}</div><small>${L("За тази линия няма официално разписание. В деня на пътуването тук ще има време на живо.", "This line has no official timetable. On the day of the trip, live times will appear here.")}</small>`;
    return;
  }
  if (l.type !== "ride") return;
  es = new EventSource(`/api/live?routes=${encodeURIComponent(l.route)}&board=${encodeURIComponent(`${l.route}:${l.board.idx}`)}`);
  es.onmessage = e => { live = JSON.parse(e.data); renderLive(l); };
}
function renderLive(l) {
  $("clock").textContent = live.clock;
  const box = $("livebox"); if (!box) return;
  const a = live.arrivals[0];
  const first = a && a.list[0];
  const demo = `<div class="demo-tag">${L("ДЕМО · автобусите са симулирани", "DEMO · vehicles are simulated")}</div>`;
  // ако има официално разписание и симулираният автобус е много по-далеч от следващия курс, по-вярно е разписанието
  const scMin = a && a.schedule ? minsUntil(a.schedule.deps[0].dep) : null;
  if (first && !(scMin != null && scMin >= 0 && first.mins > scMin + 5)) {
    box.className = "livebox ok";
    box.innerHTML = `${demo}<div class="big">${first.mins <= 0 ? L("Идва сега", "Arriving now") : L(`след ${first.mins} мин`, `in ${first.mins} min`)}</div>
      <div>${L("до", "to")} „${esc(l.board.name)}“ ${L("около", "around")} ${first.eta}${first.stopsAway ? ` · ${first.stopsAway} ${first.stopsAway === 1 ? L("спирка преди вас", "stop away") : L("спирки преди вас", "stops away")}` : ""} · ${first.km} ${L("км", "km")}</div>
      ${crowd(first.phones, l.kind)}${first.confidence ? `<div class="conf"><span style="width:${first.confidence}%"></span></div><small>${L("Увереност, че това е автобусът", "Confidence that this is the bus")}: ${first.confidence}%${first.real ? " · " + L("с истински телефони", "with real phones") : ""}</small><br>` : ""}
      <small>${uiIcon("phone", 16)} ${L(`изчислено от ${first.phones} анонимни телефона в автобуса`, `calculated from ${first.phones} anonymous phones on board`)}</small>`;
    if (notifyAt != null && !notified && first.mins <= notifyAt) { notified = true; try { new Notification(L("Автобусът идва", "Your vehicle is coming"), { body: L(`${shortName(l.name)}: след ${first.mins} мин на „${l.board.name}“`, `${shortName(l.name)}: in ${first.mins} min at „${l.board.name}“`) }); } catch { /* */ } }
  } else if (a && a.schedule) {
    // няма автобус с телефони, но има официално разписание
    const sc = a.schedule, d0 = sc.deps[0], off = a.official?.list?.find(x => x.dep === d0.dep);
    const eta = off ? off.eta : d0.dep, m = minsUntil(eta);
    box.className = off ? "livebox ok" : "livebox est";
    box.innerHTML = `${off ? `<div class="demo-tag real">${L("НА ЖИВО · официални данни", "LIVE · official data")}</div>` : ""}<div class="big">${m <= 0 ? L("Идва сега", "Arriving now") : L(`в ${eta}`, `at ${eta}`)}${m > 0 ? ` <span class="sub">(${L("след", "in")} ${m} ${L("мин", "min")})</span>` : ""}</div>
      <div>${off ? `${L("по разписание", "scheduled")} ${d0.dep} ${lateTag(off.delayMin)}` : L("По разписание", "Scheduled")}${sc.deps.length > 1 ? ` · ${L("следващи", "then")} ${sc.deps.slice(1).map(d => d.dep).join(", ")}` : ""}</div>
      <small>${L(`Официално разписание: ${esc(sc.source)}. Когато в автобуса има пътник с приложението, тук ще се появи точното време на живо.`, `Official timetable: ${esc(sc.source)}. When a passenger with the app is on board, the exact live time will appear here.`)}</small>`;
  } else {
    const e = a && a.estimate;
    box.className = "livebox est";
    box.innerHTML = `${demo}<div class="big">${e ? (e.tomorrow ? L(`утре около ${e.eta}`, `tomorrow around ${e.eta}`) : L(`около ${e.eta}`, `around ${e.eta}`)) : L("няма данни", "no data")}${e && !e.tomorrow ? ` <span class="sub">(~${e.mins} ${L("мин", "min")})</span>` : ""}</div>
      ${e ? L(`<div>Ориентировъчно: тръгва от „${esc(e.from)}“ около ${e.dep} и стига до вашата спирка около ${e.eta}.</div>
      <small>Официално разписание за тази линия няма. Времето е изчислено от обичайния интервал (около ${e.headway} мин). Когато в автобуса има пътник с приложението, тук ще се появи точното време на живо.</small>`, `<div>Estimated: leaves „${esc(e.from)}“ around ${e.dep} and reaches your stop around ${e.eta}.</div>
      <small>There is no official timetable for this line. The time is estimated from the usual interval (about ${e.headway} min). When a passenger with the app is on board, the exact live time will appear here.</small>`) : ""}`;
  }
  // на картата: само първият автобус към вас, плавно движещ се
  const v = first && box.className.includes("ok") && live.vehicles.find(x => x.id === first.vehicle);
  if (v) moveBus([v.lon, v.lat], v.id, `<div class="busm">${modeIcon(modeOf(l), 38)}<em>${first.mins}′</em></div>`);
  else removeBus();
  const ov = a?.official?.list?.find(x => x.lat != null);
  if (ov) setOfficial([ov.lon, ov.lat], offHtml(modeOf(l), `${Math.max(0, minsUntil(ov.eta))}′`)); else setOfficial(null);
}

// ---------- Запазени маршрути ----------
async function saveRoute() {
  if (!me) return openProfile();
  const routes = [...(me.data.routes || [])];
  if (routes.some(r => r.from.label === place.from.label && r.to.label === place.to.label)) return toast(L("Маршрутът вече е запазен.", "This route is already saved."));
  routes.unshift({ from: place.from, to: place.to, name: `${place.from.label} → ${place.to.label}` });
  const r = await call("/api/me", "PUT", { routes });
  if (r.data) { me.data = r.data; renderQuick(); toast(L("Маршрутът е запазен в профила.", "Route saved to your profile.")); }
}

// ---------- Профилен панел ----------
function openProfile(focus) {
  const P = me?.data.places || {};
  const placeRow = (k, icon, n) => `<div class="prow"><span>${icon} ${n}</span><em>${P[k] ? esc(P[k].label) : L("не е зададено", "not set")}</em>
    <button class="mini" data-set="${k}" title="${L("Задай от полето „Откъде“ или „Докъде“", "Set from the From or To field")}">${L("Задай", "Set")}</button>${P[k] ? `<button class="mini" data-del="${k}">✕</button>` : ""}</div>`;
  const acc = me ? `
    <div class="pp-user"><div class="avatar big">${esc(me.name[0].toUpperCase())}</div><div><b>${esc(me.name)}</b><small>${L("Вашето местоположение остава анонимно и не се пази в профила.", "Your location stays anonymous and is never stored in your profile.")}</small></div></div>
    <h4>${L("Запазени места", "Saved places")}</h4>${PLACES().map(([k, i, n]) => placeRow(k, i, n)).join("")}
    <p class="hint">${L("„Задай“ взема мястото от полето „Докъде“ (или „Откъде“, ако „Докъде“ е празно). Може и с щракване на картата.", "“Set” takes the place from the To field (or From, if To is empty). You can also click on the map.")}</p>
    <h4 id="routesH">${L("Запазени маршрути", "Saved routes")}</h4>
    ${(me.data.routes || []).length ? me.data.routes.map((r, i) => `<div class="prow"><button class="linkrow" data-go="${i}">${uiIcon("star")} ${esc(r.name)}</button><button class="mini" data-rdel="${i}">✕</button></div>`).join("") : `<p class="hint">${L("Още няма. Потърсете маршрут и натиснете „Запази“.", "None yet. Search for a route and press “Save”.")}</p>`}
  ` : `
    <h3>${L("Профил", "Profile")}</h3>
    <p class="hint">${L("С профил можете да запазвате дом, работа, училище и любими маршрути. Местоположението ви винаги остава анонимно.", "With a profile you can save home, work, school and favourite routes. Your location always stays anonymous.")}</p>
    <input id="pName" placeholder="${L("Потребителско име", "Username")}" autocomplete="username"><input id="pPass" type="password" placeholder="${L("Парола (поне 6 знака)", "Password (at least 6 characters)")}" autocomplete="current-password">
    <div class="row"><button class="btn" id="pLogin">${L("Вход", "Log in")}</button><button class="btn ghost" id="pReg">${L("Създай профил", "Create profile")}</button></div><div id="pErr" class="err"></div>`;
  $("profile").innerHTML = `<button class="close" id="pClose" aria-label="Затвори">✕</button>${acc}
    <h4>${L("Език", "Language")}</h4>
    <div class="seg">${[["bg", "Български"], ["en", "English"]].map(([v, n]) => `<button data-lang="${v}" class="${(settings.lang || "bg") === v ? "on" : ""}">${n}</button>`).join("")}</div>
    <h4>${L("Тема", "Theme")}</h4>
    <div class="seg">${[["light", `${uiIcon("sun", 18, "#d99a00")} ${L("Светла", "Light")}`], ["dark", `${uiIcon("moon", 18, "#2f3f73")} ${L("Тъмна", "Dark")}`], ["auto", `${uiIcon("auto", 18, "#5b6470")} ${L("Автоматично", "Auto")}`]].map(([v, n]) => `<button data-theme="${v}" class="${settings.theme === v ? "on" : ""}">${n}</button>`).join("")}</div>
    <h4>${L("Вид на картата", "Map type")}</h4>
    <div class="seg wrap">${MAP_TYPES().map(([v, n, ic, c]) => `<button data-mapt="${v}" class="${(settings.map || "auto") === v ? "on" : ""}">${uiIcon(ic, 18, c)} ${n}</button>`).join("")}</div>
    <h4>${L("Достъпност", "Accessibility")}</h4>
    <label class="switch"><input type="checkbox" id="pLarge" ${settings.large ? "checked" : ""}><span></span> ${L("Големи букви и бутони", "Large text and buttons")}</label>
    <h4>${L("Още", "More")}</h4>
    <button class="linkrow" id="pPhone">${uiIcon("phone")} ${L("Пътувам (приложение за телефона)", "Riding (phone app)")}</button>
    <button class="linkrow" id="pInfo">${uiIcon("info")} ${L("Как работи и откъде са данните", "How it works and data sources")}</button>
    ${me ? `<button class="linkrow" id="pOut">${uiIcon("logout")} ${L("Изход", "Log out")}</button><button class="linkrow danger" id="pDel">${L("Изтрий профила", "Delete profile")}</button>` : ""}`;
  $("profile").classList.remove("hidden");
  $("pClose").onclick = closeProfile;
  $("profile").querySelectorAll("[data-theme]").forEach(b => b.onclick = () => { settings.theme = b.dataset.theme; saveSettings(); openProfile(); });
  $("profile").querySelectorAll("[data-mapt]").forEach(b => b.onclick = () => setMapType(b.dataset.mapt));
  $("profile").querySelectorAll("[data-lang]").forEach(b => b.onclick = () => { settings.lang = b.dataset.lang; saveSettings(); applyLang(); openProfile(); });
  $("pLarge").onchange = e => { settings.large = e.target.checked; saveSettings(); };
  $("pPhone").onclick = () => { closeProfile(); modal(L("tplPhone", "tplPhoneEn")); };
  $("pInfo").onclick = () => { closeProfile(); modal(L("tplInfo", "tplInfoEn")); };
  if (!me) {
    const go = async path => { const r = await call(path, "POST", { name: $("pName").value, password: $("pPass").value }); if (r.error) return ($("pErr").textContent = r.error); token = r.token; store.set("kr-token", token); me = { name: r.name, data: r.data }; if (me.data.settings?.theme) { settings = { ...settings, ...me.data.settings }; applySettings(); } else saveSettings(); updateAvatar(); renderQuick(); openProfile(); refreshView(); };
    $("pLogin").onclick = () => go("/api/login"); $("pReg").onclick = () => go("/api/register");
    $("pPass").onkeydown = e => { if (e.key === "Enter") go("/api/login"); };
    return;
  }
  $("pOut").onclick = async () => { await call("/api/logout", "POST"); token = null; me = null; store.set("kr-token", null); updateAvatar(); renderQuick(); openProfile(); refreshView(); };
  $("pDel").onclick = async () => { if (!confirm(L("Да изтрия ли профила и всичко запазено в него?", "Delete your profile and everything saved in it?"))) return; await call("/api/me", "DELETE"); token = null; me = null; store.set("kr-token", null); updateAvatar(); renderQuick(); openProfile(); refreshView(); };
  $("profile").querySelectorAll("[data-set]").forEach(b => b.onclick = async () => {
    const src = place.to || place.from;
    if (!src) return toast(L("Първо изберете място в „Откъде“ или „Докъде“, или щракнете на картата.", "First choose a place in From or To, or click on the map."));
    const r = await call("/api/me", "PUT", { places: { [b.dataset.set]: src } }); if (r.data) { me.data = r.data; renderQuick(); openProfile(); }
  });
  $("profile").querySelectorAll("[data-del]").forEach(b => b.onclick = async () => { const r = await call("/api/me", "PUT", { places: { [b.dataset.del]: null } }); if (r.data) { me.data = r.data; renderQuick(); openProfile(); } });
  $("profile").querySelectorAll("[data-rdel]").forEach(b => b.onclick = async () => { const routes = me.data.routes.filter((_, i) => i !== +b.dataset.rdel); const r = await call("/api/me", "PUT", { routes }); if (r.data) { me.data = r.data; renderQuick(); openProfile(); } });
  $("profile").querySelectorAll("[data-go]").forEach(b => b.onclick = () => { const r = me.data.routes[+b.dataset.go]; closeProfile(); place.from = r.from; place.to = r.to; $("from").value = r.from.label; $("to").value = r.to.label; drawEnds(); search(); });
  if (focus === "routes") $("routesH")?.scrollIntoView();
  map.triggerRepaint();
}
// превежда статичния текст на страницата и прерисува отворения изглед
function applyLang() {
  document.documentElement.lang = settings.lang === "en" ? "en" : "bg";
  $("from").placeholder = L("Откъде?", "From?"); $("to").placeholder = L("Докъде?", "To?");
  document.querySelector(".brand b").textContent = L("Къде е рейсът?", "Where's my bus?");
  document.querySelector(".brand span").textContent = L("от всяка точка до всяка точка в България", "from any point to any point in Bulgaria");
  $("clockBox").title = L("Демо версия: автобусите са симулирани", "Demo version: vehicles are simulated");
  document.querySelector(".demo-badge").textContent = L("ДЕМО", "DEMO");
  if (map.isStyleLoaded()) setMapLabels();
  document.title = L("Къде е рейсът?", "Where's my bus?");
  $("swap").title = $("swap").ariaLabel = L("Размени", "Swap");
  $("avatar").ariaLabel = L("Профил и настройки", "Profile and settings");
  renderQuick(); renderWhen();
  if (cur) renderTrip(); else if (options.length && place.from && place.to) search(); else welcome();
}
// след вход/изход: бутоните „Запази“ се показват или скриват веднага
function refreshView() { if (cur) renderTrip(); else if (options.length && place.from && place.to) search(); }
function closeProfile() { $("profile").classList.add("hidden"); map.triggerRepaint(); }
function updateAvatar() { if (me) $("avatar").textContent = me.name[0].toUpperCase(); else $("avatar").innerHTML = uiIcon("user", 30); $("avatar").classList.toggle("in", !!me); }
$("avatar").onclick = () => $("profile").classList.contains("hidden") ? openProfile() : closeProfile();

// ---------- Общи ----------
function modal(tpl) {
  $("modalBody").innerHTML = $(tpl).innerHTML;
  $("modal").classList.remove("hidden");
  $("modalBody").querySelectorAll(".phoneUrl").forEach(x => (x.textContent = `${location.origin}/phone.html`));
}
$("modalClose").onclick = () => { $("modal").classList.add("hidden"); $("modalBody").innerHTML = ""; };
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add("hidden"), 4000); }

function welcome() {
  $("content").innerHTML = `<div class="welcome">
    <h2>${L("Накъде днес?", "Where to today?")}</h2>
    <p>${L("Напиши откъде тръгваш и накъде отиваш, или просто цъкни на картата.", "Type where you start and where you're going, or just tap the map.")}</p>
    <p class="hint">${L("Автобуси, трамваи, метро и влакове в цяла България. Виждаш само автобуса, който ти трябва сега, и кога идва.", "Buses, trams, metro and trains across Bulgaria. You only see the bus you need right now, and when it comes.")}</p>
    <div class="prov">
      <b>${uiIcon("village", 22)} ${L("Направено и за селата и малките градове", "Made for villages and small towns too")}</b>
      <p>${L("Междуградският автобус минава рядко, а разписанието му почти никога го няма в интернет. Ако го изпуснеш, чакаш час или два на спирка без табло. Тук пътниците в автобуса сами показват къде е той, без GPS в автобуса и без разходи за общината.", "The intercity bus runs rarely and its timetable is almost never online. Miss it and you wait an hour or two at a stop with no board. Here the passengers on board show where it is, with no GPS in the bus and no cost for the municipality.")}</p>
    </div>
  </div>`;
}

// мобилен изглед: панелът се плъзга нагоре/надолу
$("grip").onclick = () => $("panel").classList.toggle("collapsed");

setInterval(() => { if (!es) $("clock").textContent = new Date().toLocaleTimeString("bg-BG", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Sofia" }); }, 1000);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => settings.theme === "auto" && applySettings());

(async function init() {
  applySettings();
  updateAvatar();
  $("clock").textContent = new Date().toLocaleTimeString("bg-BG", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Sofia" });
  applyLang();
  if (token) { const r = await call("/api/me"); if (!r.error) { me = r; if (r.data.settings?.theme) { settings = { ...settings, ...r.data.settings }; applySettings(); } } else { token = null; store.set("kr-token", null); } }
  updateAvatar(); renderQuick();
  // споделено пътуване на живо
  const sm = /^#s=([a-z0-9]{6,12})$/.exec(location.hash);
  if (sm) return viewShare(sm[1]);
  // споделена връзка
  try { const [f, t] = JSON.parse(decodeURIComponent(location.hash.slice(1))); if (f && t) { place.from = f; place.to = t; $("from").value = f.label; $("to").value = t.label; drawEnds(); search(); } } catch { /* няма */ }
})();
