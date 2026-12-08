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
  build: { rollupOptions: { input: { main: "index.html", phone: "phone.html" } } }
});
