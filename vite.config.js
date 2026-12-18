import { defineConfig } from "vite";

// По време на разработка (npm run dev) сървърът с алгоритъма работи вътре във Vite.
export default defineConfig({
  plugins: [{
    name: "kade-e-reysat-api",
    async configureServer(server) {
      const { createApp } = await import("./server/app.js");
      const app = createApp();
      server.middlewares.use((req, res, next) => { app.handle(req, res, next); });
    }
  }],
  build: {
    rollupOptions: {
      input: { main: "index.html", phone: "phone.html" },
      // библиотеката за картата (MapLibre) е отделен файл: браузърът я пази и не я тегли отново при всяка нова версия
      output: { manualChunks: id => (id.includes("node_modules/maplibre-gl") ? "maplibre" : undefined) }
    },
    // MapLibre сама е около 1 MB (сгъстено около 270 KB); това е нормално за векторна карта
    chunkSizeWarningLimit: 1100
  }
});
