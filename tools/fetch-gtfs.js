// Сваля всички разписания от Националната точка за достъп в папка data-gtfs/.
// На Vercel се пуска при всяко сглобяване (npm run build:vercel), а Vercel Cron пуска ново сглобяване всеки ден.
import { FeedStore } from "../server/gtfs.js";

const store = new FeedStore("data-gtfs");
await store.update();
console.log(`Готово: ${store.feeds.size} разписания.`);
