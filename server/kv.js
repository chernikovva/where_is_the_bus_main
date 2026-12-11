// Малко хранилище „ключ → стойност“. На Vercel паметта на сървъра не е обща и файловете не се пазят,
// затова профилите и споделените пътувания отиват в Upstash Redis (безплатен, добавя се от Vercel → Storage).
// Ако няма такава база (например на твоя компютър), всичко работи както досега: в паметта и във файл.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const hasKV = !!(URL_ && TOKEN);
async function cmd(...args) {
  const r = await fetch(URL_, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`Redis HTTP ${r.status}`);
  return (await r.json()).result;
}
export const kv = {
  async get(key) { const v = await cmd("GET", key); return v == null ? null : JSON.parse(v); },
  async set(key, value, seconds) { return seconds ? cmd("SET", key, JSON.stringify(value), "EX", String(seconds)) : cmd("SET", key, JSON.stringify(value)); },
  async del(key) { return cmd("DEL", key); },
  // подредено множество (точки от телефони по време)
  async zadd(key, score, member) { return cmd("ZADD", key, String(score), member); },
  async zrangeAfter(key, after) { return cmd("ZRANGEBYSCORE", key, `(${after}`, "+inf"); },
  async ztrim(key, before) { return cmd("ZREMRANGEBYSCORE", key, "-inf", String(before)); },
  async expire(key, s) { return cmd("EXPIRE", key, String(s)); }
};
