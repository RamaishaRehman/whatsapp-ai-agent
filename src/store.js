// Where the bot keeps chat memory and drafts waiting for your approval.
// On Vercel: Upstash Redis (free), because serverless functions forget everything between requests.
// Locally without Redis settings: in memory.
import { Redis } from "@upstash/redis";

const HISTORY_KEEP = 20; // messages kept per contact
const PENDING_TTL = 60 * 60 * 48; // drafts expire after 2 days
const DAY = 60 * 60 * 24;

/** @typedef {{id: string, to: string, name: string, relation?: string, text: string, draft: string, note: string, createdAt: number}} Pending */

export function createStore() {
  const hasRedis = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
    (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN);
  return hasRedis ? redisStore(Redis.fromEnv()) : memoryStore();
}

export function memoryStore() {
  const history = new Map();
  const seenIds = new Set();
  const pending = new Map();
  const ownerMsg = new Map();
  const byContact = new Map();
  const missed = [];
  return {
    kind: "memory",
    async firstTime(id) {
      if (seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    },
    async getHistory(phone) { return history.get(phone) ?? []; },
    async addHistory(phone, entry) {
      const list = [...(history.get(phone) ?? []), entry].slice(-HISTORY_KEEP);
      history.set(phone, list);
    },
    async savePending(p) { pending.set(p.id, p); byContact.set(p.to, p.id); },
    async getPending(id) { return pending.get(id) ?? null; },
    async deletePending(id) {
      const p = pending.get(id);
      pending.delete(id);
      if (p && byContact.get(p.to) === id) byContact.delete(p.to);
    },
    async pendingForContact(phone) { const id = byContact.get(phone); return id ? pending.get(id) ?? null : null; },
    async linkOwnerMessage(ownerMsgId, pendingId) { ownerMsg.set(ownerMsgId, pendingId); },
    async pendingForOwnerMessage(ownerMsgId) { const id = ownerMsg.get(ownerMsgId); return id ? pending.get(id) ?? null : null; },
    async listPending() { return [...pending.values()].sort((a, b) => a.createdAt - b.createdAt); },
    async saveMissedAlert(text) { missed.push(text); },
    async takeMissedAlerts() { return missed.splice(0); },
  };
}

export function redisStore(redis) {
  const k = (...parts) => ["wa", ...parts].join(":");
  return {
    kind: "redis",
    async firstTime(id) { return (await redis.set(k("seen", id), 1, { nx: true, ex: DAY })) === "OK"; },
    async getHistory(phone) { return (await redis.lrange(k("hist", phone), 0, -1)) ?? []; },
    async addHistory(phone, entry) {
      await redis.rpush(k("hist", phone), entry);
      await redis.ltrim(k("hist", phone), -HISTORY_KEEP, -1);
    },
    async savePending(p) {
      await redis.set(k("pending", p.id), p, { ex: PENDING_TTL });
      await redis.set(k("bycontact", p.to), p.id, { ex: PENDING_TTL });
      await redis.zadd(k("pending-index"), { score: p.createdAt, member: p.id });
    },
    async getPending(id) { return (await redis.get(k("pending", id))) ?? null; },
    async deletePending(id) {
      const p = await redis.get(k("pending", id));
      await redis.del(k("pending", id));
      await redis.zrem(k("pending-index"), id);
      if (p && (await redis.get(k("bycontact", p.to))) === id) await redis.del(k("bycontact", p.to));
    },
    async pendingForContact(phone) {
      const id = await redis.get(k("bycontact", phone));
      return id ? (await redis.get(k("pending", id))) ?? null : null;
    },
    async linkOwnerMessage(ownerMsgId, pendingId) { await redis.set(k("ownermsg", ownerMsgId), pendingId, { ex: PENDING_TTL }); },
    async pendingForOwnerMessage(ownerMsgId) {
      const id = await redis.get(k("ownermsg", ownerMsgId));
      return id ? (await redis.get(k("pending", id))) ?? null : null;
    },
    async listPending() {
      const ids = await redis.zrange(k("pending-index"), 0, -1);
      const items = [];
      for (const id of ids) {
        const p = await redis.get(k("pending", id));
        if (p) items.push(p);
        else await redis.zrem(k("pending-index"), id); // expired
      }
      return items;
    },
    // Alerts that couldn't be delivered because WhatsApp's 24h window was closed; kept for 7 days.
    async saveMissedAlert(text) {
      await redis.rpush(k("missed-alerts"), text);
      await redis.expire(k("missed-alerts"), 7 * DAY);
    },
    async takeMissedAlerts() {
      const items = (await redis.lrange(k("missed-alerts"), 0, -1)) ?? [];
      if (items.length) await redis.del(k("missed-alerts"));
      return items;
    },
  };
}
