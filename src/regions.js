// Големите градове с градски транспорт. Приложението е за хората от провинцията, затова някои функции
// (сигнали от пътниците, карта за общините, „предложи разписание“, „изчакай ме“) работят само извън тях.
// Използва се и от сървъра, и от браузъра. Нов град се добавя с център и радиус в метри.
export const BIG_CITIES = [
  { n: "София", lat: 42.6977, lon: 23.3219, r: 14000 },
  { n: "Пловдив", lat: 42.1442, lon: 24.7495, r: 9000 },
  { n: "Бургас", lat: 42.5048, lon: 27.4626, r: 9000 }
];
export const distM = (a, b) => Math.hypot((a.lat - b.lat) * 110540, (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180));
export const bigCity = p => (p && Number.isFinite(p.lat) ? BIG_CITIES.find(c => distM(c, p) <= c.r) || null : null);
export const outsideBig = p => !!p && Number.isFinite(p.lat) && !bigCity(p);
