// Webhook handlers shared by Vercel (api/webhook.js) and the local dev server (src/dev.js).
import crypto from "node:crypto";
import { loadProfile } from "./profile.js";
import { createAgent } from "./agent.js";
import { createWhatsApp } from "./whatsapp.js";
import { createStore } from "./store.js";
import { createBot } from "./bot.js";

const REQUIRED = ["GEMINI_API_KEY", "WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WEBHOOK_VERIFY_TOKEN", "OWNER_PHONE"];

let bot;
function getBot() {
  if (!bot) {
    const missing = REQUIRED.filter((k) => !process.env[k]);
    if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
    if (!process.env.WHATSAPP_APP_SECRET) console.warn("[config] WHATSAPP_APP_SECRET is not set: webhook signatures are not checked.");
    const profile = loadProfile();
    bot = createBot({
      agent: createAgent(profile),
      whatsapp: createWhatsApp(),
      store: createStore(),
      profile,
      ownerPhone: process.env.OWNER_PHONE,
      ownerTemplate: process.env.OWNER_TEMPLATE,
      ownerTemplateLang: process.env.OWNER_TEMPLATE_LANG,
    });
  }
  return bot;
}

/** Meta calls this once when you save the webhook URL, to check it's yours. */
export function handleVerify(request) {
  const q = new URL(request.url).searchParams;
  const expected = (process.env.WEBHOOK_VERIFY_TOKEN || "").trim();
  const given = (q.get("hub.verify_token") || "").trim();
  if (!expected) {
    console.error("[config] WEBHOOK_VERIFY_TOKEN is not set: add it in Vercel and redeploy.");
  } else if (q.get("hub.mode") !== "subscribe") {
    console.warn(`[webhook] verify check failed: hub.mode is "${q.get("hub.mode")}", expected "subscribe"`);
  } else if (given !== expected) {
    console.warn(
      `[webhook] verify check failed: the token doesn't match WEBHOOK_VERIFY_TOKEN ` +
        `(received ${given.length} characters, expected ${expected.length})`
    );
  } else {
    return new Response(q.get("hub.challenge") || "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

/**
 * Every incoming message arrives here. Returns the 200 response at once and the work to finish
 * afterwards (Meta resends if it doesn't get a quick 200).
 */
export async function handleIncoming(request) {
  const raw = await request.text();
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (secret && !validSignature(raw, request.headers.get("x-hub-signature-256"), secret)) {
    console.warn("[webhook] rejected a request with a bad signature");
    return { response: new Response("Bad signature", { status: 401 }), work: Promise.resolve() };
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return { response: new Response("Bad JSON", { status: 400 }), work: Promise.resolve() };
  }
  let instance;
  try {
    instance = getBot();
  } catch (err) {
    console.error("[config] The assistant can't start:", err.message);
    return { response: new Response("Server not configured, see the logs", { status: 500 }), work: Promise.resolve() };
  }
  const work = instance.handleWebhook(body).catch((err) => console.error("[webhook]", err));
  return { response: new Response("OK", { status: 200 }), work };
}

export function validSignature(raw, header, secret) {
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(header || "");
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
