// Профили: регистрация, вход, запазени места и маршрути, настройки.
// Паролите се пазят само като солен хеш (scrypt). Профилът НИКОГА не се свързва с местоположение:
// точките от телефона идват с отделен анонимен идентификатор, без ключа за вход.

import fs from "node:fs";
import crypto from "node:crypto";
import { kv, hasKV } from "./kv.js";

export class Users {
  constructor(file) {
    this.file = file;
    try { this.db = JSON.parse(fs.readFileSync(file, "utf8")); } catch { this.db = { users: {}, sessions: {} }; }
    this.seed();
  }
  // с база (Vercel): преди всяка заявка взимаме последното състояние, след промяна го записваме
  async sync() { if (hasKV) { try { this.db = (await kv.get("kr:users")) || { users: {}, sessions: {} }; } catch { /* остава в паметта */ } } this.seed(); }
  // тестов профил за журито (регламентът изисква тестови акаунти): име test, парола от TEST_PASSWORD
  seed() {
    if (this.db.users.test) return;
    const salt = crypto.randomBytes(16).toString("hex");
    this.db.users.test = { salt, hash: Users.hash(process.env.TEST_PASSWORD || "noit2027", salt), created: Date.now(), test: true, data: { places: {}, routes: [], settings: {} } };
    this.save();
  }
  save() {
    if (hasKV) { this.pending = kv.set("kr:users", this.db).catch(() => {}); return; }
    try { fs.writeFileSync(this.file, JSON.stringify(this.db)); } catch { /* без запис */ }
  }

  static hash(pw, salt) { return crypto.scryptSync(pw, salt, 32).toString("hex"); }

  register(name, pw) {
    name = String(name || "").trim().toLowerCase();
    if (!/^[\p{L}\p{N}._@-]{3,40}$/u.test(name)) return { error: "Потребителското име трябва да е 3-40 знака (букви, цифри, . _ - @)." };
    if (String(pw || "").length < 6) return { error: "Паролата трябва да е поне 6 знака." };
    if (this.db.users[name]) return { error: "Това име е заето." };
    const salt = crypto.randomBytes(16).toString("hex");
    this.db.users[name] = { salt, hash: Users.hash(pw, salt), created: Date.now(), data: { places: {}, routes: [], settings: {} } };
    return this.login(name, pw);
  }

  login(name, pw) {
    name = String(name || "").trim().toLowerCase();
    const u = this.db.users[name];
    if (!u || !crypto.timingSafeEqual(Buffer.from(u.hash, "hex"), Buffer.from(Users.hash(String(pw || ""), u.salt), "hex"))) return { error: "Грешно име или парола." };
    const token = crypto.randomBytes(24).toString("hex");
    this.db.sessions[token] = { name, t: Date.now() };
    this.save();
    return { token, name, data: u.data };
  }

  who(token) {
    const s = token && this.db.sessions[token];
    if (!s || Date.now() - s.t > 90 * 864e5) return null;
    return { name: s.name, user: this.db.users[s.name] };
  }

  logout(token) { delete this.db.sessions[token]; this.save(); }

  // запазваме само известни полета, с ограничения по размер
  update(token, data) {
    const w = this.who(token);
    if (!w) return { error: "Не сте влезли." };
    const clean = p => p && Number.isFinite(+p.lat) && Number.isFinite(+p.lon) ? { label: String(p.label || "").slice(0, 80), lat: +(+p.lat).toFixed(5), lon: +(+p.lon).toFixed(5) } : null;
    const d = w.user.data;
    if (data.places) for (const k of ["home", "work", "school"]) if (k in data.places) d.places[k] = clean(data.places[k]);
    if (Array.isArray(data.routes)) d.routes = data.routes.slice(0, 30).map(r => ({ from: clean(r.from), to: clean(r.to), name: String(r.name || "").slice(0, 60) })).filter(r => r.from && r.to);
    if (data.settings) d.settings = { theme: ["dark", "auto"].includes(data.settings.theme) ? data.settings.theme : "light", large: !!data.settings.large, lang: data.settings.lang === "en" ? "en" : "bg", prefs: (Array.isArray(data.settings.prefs) ? data.settings.prefs : []).filter(x => ["lesswalk", "notransfer", "notrain", "access", "student"].includes(x)), map: ["light", "grey", "satellite", "terrain"].includes(data.settings.map) ? data.settings.map : "auto",
      // допълнителни функции, които се включват от настройките
      x: Object.fromEntries(["lastBus", "prices", "offline", "voice", "stopInfo", "student"].map(k => [k, !!data.settings.x?.[k]])),
      fuel: Number.isFinite(+data.settings.fuel) && +data.settings.fuel > 0 && +data.settings.fuel < 10 ? +(+data.settings.fuel).toFixed(2) : null };
    // ученическа карта: само вид и дата на валидност (без номер)
    if (data.card !== undefined) d.card = data.card && /^\d{4}-\d\d-\d\d$/.test(data.card.until || "") ? { type: ["student", "pupil"].includes(data.card.type) ? data.card.type : "pupil", until: data.card.until } : null;
    this.save();
    return { ok: true, data: d };
  }

  remove(token) {
    const w = this.who(token);
    if (!w) return { error: "Не сте влезли." };
    if (w.user.test) return { error: "Тестовият профил не може да се изтрие." };
    delete this.db.users[w.name];
    for (const [t, s] of Object.entries(this.db.sessions)) if (s.name === w.name) delete this.db.sessions[t];
    this.save();
    return { ok: true };
  }
}
