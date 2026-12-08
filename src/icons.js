// Икони за видовете транспорт: цветен квадрат с бяла фигура вътре (като знаците на спирките).
export const MODES = {
  bus: { color: "#d62828", name: "Автобус" },
  intercity: { color: "#9b2335", name: "Междуградски автобус" },
  trolley: { color: "#16884a", name: "Тролейбус" },
  tram: { color: "#ee8a00", name: "Трамвай" },
  metro: { color: "#6a3fc1", name: "Метро" },
  train: { color: "#3d4a5c", name: "Влак" },
  intl: { color: "#0e7c86", name: "Международен" },
  walk: { color: "#111111", name: "Пеша" },
  car: { color: "#111111", name: "Такси или кола" }
};

export function modeOf(leg) {
  if (leg.type === "train") return "train";
  const k = leg.kind || "";
  if (k === "метро") return "metro";
  if (k === "трамвай") return "tram";
  if (k === "тролейбус") return "trolley";
  if (k === "градска") return "bus";
  if (k === "международна") return "intl";
  return "intercity";
}

const busBody = c => `<rect x="4" y="4" width="16" height="14" rx="2.2" fill="#fff"/><rect x="6" y="6.3" width="12" height="5.4" rx=".8" fill="${c}"/><circle cx="8" cy="15" r="1.3" fill="${c}"/><circle cx="16" cy="15" r="1.3" fill="${c}"/><rect x="5.6" y="17.5" width="2.8" height="3" rx=".8" fill="#fff"/><rect x="15.6" y="17.5" width="2.8" height="3" rx=".8" fill="#fff"/>`;
const SHAPES = {
  bus: busBody, intercity: busBody, intl: busBody,
  trolley: c => `<path d="M8.5 4.2 12 .8M11.5 4.2 15 .8" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>` + busBody(c),
  tram: c => `<path d="M9 1.2h6M12 1.2v3" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/><rect x="5" y="4.2" width="14" height="14" rx="2.5" fill="#fff"/><rect x="7" y="6.4" width="10" height="5" rx=".8" fill="${c}"/><circle cx="9" cy="15" r="1.2" fill="${c}"/><circle cx="15" cy="15" r="1.2" fill="${c}"/><path d="M7.5 21.5 9 18.2M16.5 21.5 15 18.2" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>`,
  walk: () => `<circle cx="12.6" cy="3.6" r="2" fill="#fff"/><path d="M11.2 7.2 8.4 9.3 7.6 13M11.2 7.2l1.4 5.2 3.2 2.6M12.6 12.4 10.6 16.6 8.6 21M13.4 8.6l2.4 2.2 2.4.6M15.8 15l.9 6" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  car: () => `<path d="M6.2 6.6A2 2 0 0 1 8.1 5.2h7.8a2 2 0 0 1 1.9 1.4L19.2 11H4.8z" fill="#fff"/><rect x="3.2" y="10.4" width="17.6" height="6.6" rx="1.8" fill="#fff"/><path d="M7.4 7.4h9.2l.9 2.8H6.5z" fill="#111"/><circle cx="7.3" cy="13.7" r="1.3" fill="#111"/><circle cx="16.7" cy="13.7" r="1.3" fill="#111"/><rect x="4.4" y="16.4" width="3" height="3" rx=".8" fill="#fff"/><rect x="16.6" y="16.4" width="3" height="3" rx=".8" fill="#fff"/>`,
  metro: () => `<path d="M4.5 19.5V4.5h3.3L12 11.6l4.2-7.1h3.3v15h-3V10.2L12 16.3 7.5 10.2v9.3z" fill="#fff"/>`,
  train: c => `<path d="M7 3h10a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z" fill="#fff"/><rect x="6.3" y="5.6" width="11.4" height="5" rx=".8" fill="${c}"/><circle cx="8.3" cy="14.5" r="1.2" fill="${c}"/><circle cx="15.7" cy="14.5" r="1.2" fill="${c}"/><path d="M7.5 21.5 9.3 18M16.5 21.5 14.7 18" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>`
};

// size в пиксели; label: малък текст (напр. номер на линията)
export function modeIcon(mode, size = 30) {
  const c = MODES[mode]?.color || MODES.bus.color;
  return `<span class="mi" style="--mc:${c};width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" width="${Math.round(size * 0.72)}" height="${Math.round(size * 0.72)}" aria-hidden="true">${SHAPES[mode](c)}</svg></span>`;
}

// Икони за интерфейса: същият стил (цветен квадрат с бяла фигура) вместо емоджита.
const UI = {
  home: () => `<path d="M12 3 2.5 11h2.8v9.5h5.2v-6h3v6h5.2V11h2.8z" fill="#fff"/>`,
  work: () => `<path fill-rule="evenodd" d="M9 6V4.6C9 3.7 9.7 3 10.6 3h2.8c.9 0 1.6.7 1.6 1.6V6h4.4c.9 0 1.6.7 1.6 1.6v10.8c0 .9-.7 1.6-1.6 1.6H4.6c-.9 0-1.6-.7-1.6-1.6V7.6C3 6.7 3.7 6 4.6 6zm1.6 0h2.8V4.6h-2.8z" fill="#fff"/>`,
  school: () => `<path d="M12 4 1.5 9.2 12 14.4l8.2-4V16h1.6V9.2z" fill="#fff"/><path d="M5.8 12.4v3.8c0 1.7 2.8 3.2 6.2 3.2s6.2-1.5 6.2-3.2v-3.8L12 15.5z" fill="#fff"/>`,
  pin: () => `<path fill-rule="evenodd" d="M12 2a7 7 0 0 0-7 7c0 5.3 7 13 7 13s7-7.7 7-13a7 7 0 0 0-7-7zm0 9.6a2.6 2.6 0 1 1 0-5.2 2.6 2.6 0 0 1 0 5.2z" fill="#fff"/>`,
  recent: c => `<circle cx="12" cy="12" r="9" fill="#fff"/><path d="M12 6.5V12l3.6 2.2" stroke="${c}" stroke-width="2" stroke-linecap="round" fill="none"/>`,
  star: () => `<path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9z" fill="#fff"/>`,
  starOff: () => `<path d="M12 4.6l2.3 4.7 5.2.7-3.8 3.6.9 5.1L12 16.3l-4.6 2.4.9-5.1-3.8-3.6 5.2-.7z" stroke="#fff" stroke-width="1.9" stroke-linejoin="round" fill="none"/>`,
  flag: () => `<path d="M5 2.5h2v19H5z" fill="#fff"/><path d="M7.5 3.5h12l-3 4 3 4h-12z" fill="#fff"/>`,
  link: () => `<path d="M10.2 13.8a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6l-1.1 1.1M13.8 10.2a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1.1-1.1" stroke="#fff" stroke-width="2.3" stroke-linecap="round" fill="none"/>`,
  phone: c => `<rect x="6.5" y="2" width="11" height="20" rx="2.2" fill="#fff"/><rect x="8.3" y="4.5" width="7.4" height="12.5" rx=".6" fill="${c}"/><circle cx="12" cy="19.4" r="1" fill="${c}"/>`,
  info: c => `<circle cx="12" cy="12" r="9.5" fill="#fff"/><circle cx="12" cy="7.4" r="1.4" fill="${c}"/><path d="M12 10.5v7" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>`,
  logout: () => `<path d="M13.5 4H5.5v16h8" stroke="#fff" stroke-width="2.2" stroke-linejoin="round" fill="none"/><path d="M10 12h10m-3.5-3.8L20.3 12l-3.8 3.8" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  sun: () => `<circle cx="12" cy="12" r="4.2" fill="#fff"/><path d="M12 2v2.6M12 19.4V22M2 12h2.6M19.4 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`,
  moon: () => `<path d="M20 14.6A8.6 8.6 0 0 1 9.4 4 8.6 8.6 0 1 0 20 14.6z" fill="#fff"/>`,
  auto: c => `<circle cx="12" cy="12" r="8.5" fill="#fff"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="${c}"/><circle cx="12" cy="12" r="8.5" stroke="#fff" stroke-width="1.6" fill="none"/>`,
  warn: c => `<path d="M12 2.8 1.8 20.5h20.4z" fill="#fff" stroke="#fff" stroke-linejoin="round" stroke-width="1.2"/><path d="M12 9v5.5" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17.4" r="1.3" fill="${c}"/>`,
  bell: () => `<path d="M12 2.5c-.8 0-1.4.6-1.4 1.4v.8A6 6 0 0 0 6 10.6V15l-2 2.6v1h16v-1L18 15v-4.4a6 6 0 0 0-4.6-5.9v-.8c0-.8-.6-1.4-1.4-1.4zM9.5 19.6a2.5 2.5 0 0 0 5 0z" fill="#fff"/>`,
  user: () => `<circle cx="12" cy="7.6" r="4.4" fill="#fff"/><path d="M3.6 21c0-4.3 3.8-7.4 8.4-7.4s8.4 3.1 8.4 7.4z" fill="#fff"/>`,
  city: c => `<path d="M2.5 21V9.5h6V3.5h8.5v7h4.5V21z" fill="#fff"/><path d="M11 6.5h1.6v1.6H11zm2.6 0h1.6v1.6h-1.6zM11 10h1.6v1.6H11zm2.6 0h1.6v1.6h-1.6zM4.6 12.5h1.6v1.6H4.6zm0 3.4h1.6v1.6H4.6zm13.6-2h1.6v1.6h-1.6zm-7.2-.4h1.6v1.6H11zm2.6 0h1.6v1.6h-1.6z" fill="${c}"/>`,
  village: () => `<path d="M9 5 1.8 11.5h2.2V20h4v-4.5h2V20h4v-8.5h2.2z" fill="#fff"/><circle cx="18.6" cy="11" r="3.6" fill="#fff"/><path d="M18.6 13v7" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`,
  stop: c => `<rect x="5" y="2.2" width="14" height="10" rx="1.8" fill="#fff"/><path d="M9 5h6v3.6H9z" fill="${c}"/><path d="M12 12v9.5M8.5 21.5h7" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`,
  layers: () => `<path d="M12 3 2 8.2l10 5.2 10-5.2z" fill="#fff"/><path d="M4.4 11.6 2 12.8 12 18l10-5.2-2.4-1.2L12 15.5z" fill="#fff" opacity=".85"/><path d="M4.4 16.2 2 17.4l10 5.2 10-5.2-2.4-1.2L12 20.1z" fill="#fff" opacity=".7"/>`,
  map: () => `<path d="M2.5 5.5 8.5 3l7 2.5 6-2.5v15.5l-6 2.5-7-2.5-6 2.5z" fill="#fff"/><path d="M8.5 3v15.5M15.5 5.5V21" stroke="#000" stroke-opacity=".25" stroke-width="1.2"/>`,
  satellite: () => `<rect x="9" y="9" width="6" height="6" rx="1" transform="rotate(45 12 12)" fill="#fff"/><path d="m4.2 8.4 4.2-4.2 3 3-4.2 4.2zm8.4 8.4 4.2-4.2 3 3-4.2 4.2z" fill="#fff"/><path d="M4 17.5a2.5 2.5 0 0 0 2.5 2.5M3 14.5a6.5 6.5 0 0 0 6.5 6.5" stroke="#fff" stroke-width="1.5" stroke-linecap="round" fill="none"/>`,
  terrain: () => `<path d="M1.5 20 8.5 7.5l3.6 6.2 2.4-3.7L22.5 20z" fill="#fff"/><path d="M8.5 7.5 6.6 10.9l1.9-1 1.7 1.1z" fill="#000" opacity=".25"/>`,
  station: SHAPES.train,
  bus: SHAPES.bus
};
export const UI_COLORS = { layers: "#111111",  pin: "#d62828", recent: "#5b6470", star: "#d99a00", starOff: "#5b6470", warn: "#b86e00", station: "#3d4a5c", stop: "#d62828", bus: "#d62828", city: "#1f5f99", village: "#2f7d4f" };

// икона за интерфейса; color по подразбиране: тъмна (като пешеходеца)
export function uiIcon(name, size = 20, color) {
  const c = color || UI_COLORS[name] || "#111111";
  const f = UI[name] || UI.pin;
  return `<span class="mi ui" style="--mc:${c};width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" width="${Math.round(size * 0.74)}" height="${Math.round(size * 0.74)}" aria-hidden="true">${f(c)}</svg></span>`;
}
