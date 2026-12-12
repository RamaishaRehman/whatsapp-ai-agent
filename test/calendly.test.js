import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { validCalendlySignature, bookingAlert } from "../src/calendly.js";
import { createBot } from "../src/bot.js";
import { memoryStore } from "../src/store.js";
import { WhatsAppError } from "../src/whatsapp.js";
import { handleCalendly } from "../src/app.js";

const KEY = "test-signing-key-1234567890";
const sign = (raw, t, key = KEY) => `t=${t},v1=${crypto.createHmac("sha256", key).update(`${t}.${raw}`).digest("hex")}`;

const booking = (event, extra = {}) => ({
  event,
  payload: {
    uri: "https://api.calendly.com/scheduled_events/EV1/invitees/INV1",
    name: "Ali Raza",
    email: "ali@example.com",
    scheduled_event: {
      name: "30 Minute Meeting",
      start_time: "2026-12-15T06:00:00.000000Z",
      location: { type: "google_conference", join_url: "https://meet.google.com/abc-defg-hij" },
    },
    questions_and_answers: [{ question: "Topic", answer: "Budget review" }],
    ...extra,
  },
});

test("Calendly signature: valid, wrong key, tampered body and old timestamp", () => {
  const raw = JSON.stringify(booking("invitee.created"));
  const now = 1_800_000_000;
  assert.equal(validCalendlySignature(raw, sign(raw, now), KEY, now), true);
  assert.equal(validCalendlySignature(raw, sign(raw, now, "other-key"), KEY, now), false);
  assert.equal(validCalendlySignature(raw + " ", sign(raw, now), KEY, now), false);
  assert.equal(validCalendlySignature(raw, sign(raw, now - 3600), KEY, now), false);
  assert.equal(validCalendlySignature(raw, undefined, KEY, now), false);
});

test("booking alert: new booking in the owner's time zone, with place and answers", () => {
  const a = bookingAlert(booking("invitee.created"), "Asia/Karachi");
  assert.match(a.text, /📅 \*New booking\*/);
  assert.match(a.text, /Ali Raza \(ali@example\.com\)/);
  assert.match(a.text, /30 Minute Meeting/);
  assert.match(a.text, /Tue,? 15 Dec,? 11:00\s?am/i); // 06:00 UTC = 11:00 in Karachi
  assert.match(a.text, /Google Meet: https:\/\/meet\.google\.com/);
  assert.match(a.text, /Topic: Budget review/);
  assert.match(a.key, /invitee\.created/);
});

test("booking alert: cancel with reason, reschedule alerts once, other events ignored", () => {
  const c = bookingAlert(booking("invitee.canceled", { cancellation: { reason: "Sick today" } }), "UTC");
  assert.match(c.text, /❌ \*Booking canceled\*/);
  assert.match(c.text, /Reason: Sick today/);
  assert.equal(bookingAlert(booking("invitee.canceled", { rescheduled: true }), "UTC"), null);
  assert.match(bookingAlert(booking("invitee.created", { old_invitee: "https://api.calendly.com/x" }), "UTC").text, /rescheduled/);
  assert.equal(bookingAlert({ event: "routing_form_submission.created", payload: {} }), null);
  assert.equal(bookingAlert(null), null);
});

test("alert reaches the owner; if the 24h window is closed it is kept and shown on the owner's next message", async () => {
  const OWNER = "923330000000";
  let closed = true;
  const sent = [];
  const whatsapp = {
    markRead: async () => {},
    sendText: async (to, body) => {
      if (closed) throw new WhatsAppError(400, { error: { code: 131047, message: "Re-engagement" } });
      sent.push(body);
      return "id";
    },
    sendButtons: async () => "id",
    sendTemplate: async (to, name) => { sent.push(`template:${name}`); return "id"; },
  };
  const store = memoryStore();
  const bot = createBot({ agent: {}, whatsapp, store, profile: { me: { name: "Me" }, contacts: [] }, ownerPhone: OWNER, ownerTemplate: "draft_waiting" });

  assert.equal(await bot.alertOwner("📅 New booking A"), false);
  assert.deepEqual(sent, ["template:draft_waiting"]);

  closed = false;
  await bot.handleWebhook({ entry: [{ changes: [{ value: { messages: [{ id: "w1", from: OWNER, type: "text", text: { body: "hi" } }] } }] }] });
  assert.deepEqual(sent.slice(1), ["📅 New booking A", "✅ No drafts waiting."]);
  assert.deepEqual(await store.takeMissedAlerts(), []);

  assert.equal(await bot.alertOwner("📅 New booking B"), true);
  assert.equal(sent.at(-1), "📅 New booking B");
});

test("/api/calendly: 503 without a signing key, 401 on a bad signature, 200 for ignored events", async () => {
  const req = (raw, sig) => new Request("https://x/api/calendly", { method: "POST", body: raw, headers: sig ? { "calendly-webhook-signature": sig } : {} });
  delete process.env.CALENDLY_SIGNING_KEY;
  assert.equal((await handleCalendly(req("{}"))).response.status, 503);
  process.env.CALENDLY_SIGNING_KEY = KEY;
  assert.equal((await handleCalendly(req("{}", "t=1,v1=bad"))).response.status, 401);
  const raw = JSON.stringify({ event: "invitee_no_show.created", payload: {} });
  assert.equal((await handleCalendly(req(raw, sign(raw, Math.floor(Date.now() / 1000))))).response.status, 200);
  delete process.env.CALENDLY_SIGNING_KEY;
});
