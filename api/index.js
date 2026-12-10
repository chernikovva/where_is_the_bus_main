// Vercel: всички заявки към /api/... минават оттук (виж vercel.json).
// Приложението се създава веднъж на инстанция и се преизползва между заявките.
import { createApp } from "../server/app.js";

const app = createApp({ autoStart: true, serverless: true });

export default async function handler(req, res) {
  await app.handle(req, res, () => { res.statusCode = 404; res.end("Няма такъв адрес"); });
}
