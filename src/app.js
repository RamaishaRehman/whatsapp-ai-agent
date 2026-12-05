// Webhook handlers shared by Vercel (api/webhook.js) and the local dev server (src/dev.js).
import crypto from "node:crypto";
import { loadProfile } from "./profile.js";
import { createAgent } from "./agent.js";
import { createWhatsApp } from "./whatsapp.js";
import { createStore } from "./store.js";
import { createBot } from "./bot.js";

let bot;
function getBot() {
  if (!bot) {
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
  if (q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === process.env.WEBHOOK_VERIFY_TOKEN) {
    return new Response(q.get("hub.challenge"), { status: 200 });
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
  const work = getBot().handleWebhook(body).catch((err) => console.error("[webhook]", err));
  return { response: new Response("OK", { status: 200 }), work };
}

export function validSignature(raw, header, secret) {
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(header || "");
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
