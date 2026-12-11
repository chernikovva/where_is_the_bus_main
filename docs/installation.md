# Инсталация и пускане

## На компютър (Windows, macOS, Linux)

1. Инсталирайте Node.js 22 LTS от https://nodejs.org.
2. Изтеглете проекта: `git clone https://github.com/chernikovva/where_is_the_bus_main.git`
3. В папката на проекта: `npm install`
4. Пускане за разработка: `npm run dev` (отваря http://localhost:5173). В Windows може и с двойно щракване на `START.bat`.
5. Готова версия: `npm run build`, после `npm start` (http://localhost:3000).

При първото пускане сървърът сваля разписанията от Националната точка за достъп (около 35 MB) в папка `data-gtfs/`. Това отнема една до две минути. После проверява за нови на всеки 12 часа.

## Публикуване във Vercel

1. Влезте в https://vercel.com с GitHub акаунта и изберете **Add New → Project → Import** на хранилището.
2. Настройките са във `vercel.json`: сглобяване `npm run build:vercel` (сваля разписанията и сглобява страницата), функция `api/index.js` за програмния интерфейс.
3. **Storage → Upstash for Redis → Connect to project.** Без база профилите и точките от телефоните не се споделят между сървърите.
4. По желание, за ежедневно обновяване на разписанията: **Settings → Git → Deploy Hooks** (създайте адрес) и променливи `DEPLOY_HOOK_URL` и `CRON_SECRET`.
5. По желание: `TEST_PASSWORD` за паролата на тестовия профил.

## Деинсталация

Изтрийте папката на проекта. Приложението не записва нищо извън нея.
