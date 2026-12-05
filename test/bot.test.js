import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createBot, extractMessages } from "../src/bot.js";
import { memoryStore } from "../src/store.js";
import { WhatsAppError } from "../src/whatsapp.js";
import { validSignature } from "../src/app.js";

const OWNER = "923330000000";
const BOSS = "923001234567";
const profile = {
  me: { name: "Sara" },
  contacts: [{ name: "Mr. Khan", phone: "+92 300 1234567", relation: "My boss" }],
};

let n = 0;
const incoming = (from, fields) => ({
  entry: [{ changes: [{ value: {
    contacts: [{ wa_id: from, profile: { name: "WA Name" } }],
    messages: [{ id: `wamid.${++n}`, from, ...fields }],
  } }] }],
});
const text = (from, body, contextId) => incoming(from, { type: "text", text: { body }, ...(contextId ? { context: { id: contextId } } : {}) });
const tap = (buttonId) => incoming(OWNER, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: buttonId, title: "x" } } });

function setup({ ownerWindowClosed = false, ownerTemplate } = {}) {
  const sent = [];
  let ids = 0;
  const whatsapp = {
    markRead: async () => {},
    sendText: async (to, body) => {
      if (ownerWindowClosed && to === OWNER) throw new WhatsAppError(400, { error: { code: 131047, message: "Re-engagement" } });
      sent.push({ to, type: "text", body });
      return `out.${++ids}`;
    },
    sendButtons: async (to, body, buttons) => {
      if (ownerWindowClosed && to === OWNER) throw new WhatsAppError(400, { error: { code: 131047, message: "Re-engagement" } });
      const id = `out.${++ids}`;
      sent.push({ to, type: "buttons", body, buttons, id });
      return id;
    },
    sendTemplate: async (to, name) => { sent.push({ to, type: "template", name }); return `out.${++ids}`; },
  };
  const calls = [];
  const agent = {
    draftReply: async (args) => {
      calls.push(args);
      return { draft: args.hint ? `Draft (${args.hint})` : `Draft for: ${args.text}`, needs_me: true, note_for_me: "Boss needs this" };
    },
  };
  const store = memoryStore();
  const bot = createBot({ agent, whatsapp, store, profile, ownerPhone: OWNER, ownerTemplate });
  const lastDraft = () => [...sent].reverse().find((m) => m.type === "buttons");
  return { bot, sent, calls, store, lastDraft };
}

test("colleague message -> draft with Send/Skip buttons goes to the owner, not the colleague", async () => {
  const { bot, sent, calls } = setup();
  await bot.handleWebhook(text(BOSS, "Send me the Q3 report"));
  assert.equal(calls[0].from, "Mr. Khan");
  assert.equal(calls[0].relation, "My boss");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, OWNER);
  assert.match(sent[0].body, /Mr\. Khan.*My boss/);
  assert.match(sent[0].body, /Draft for: Send me the Q3 report/);
  assert.match(sent[0].body, /Boss needs this/);
  assert.deepEqual(sent[0].buttons.map((b) => b.title), ["✅ Send", "⏭️ Skip"]);
});

test("tapping Send sends the draft to the colleague and remembers it", async () => {
  const { bot, sent, store, lastDraft } = setup();
  await bot.handleWebhook(text(BOSS, "Send me the Q3 report"));
  await bot.handleWebhook(tap(lastDraft().buttons[0].id));
  const toBoss = sent.filter((m) => m.to === BOSS);
  assert.deepEqual(toBoss.map((m) => m.body), ["Draft for: Send me the Q3 report"]);
  assert.match(sent.at(-1).body, /Sent to Mr\. Khan/);
  const hist = await store.getHistory(BOSS);
  assert.deepEqual(hist.map((h) => h.role), ["them", "me"]);
  assert.equal((await store.listPending()).length, 0);
  await bot.handleWebhook(tap(lastDraft().buttons[0].id)); // tapping again
  assert.match(sent.at(-1).body, /already handled/);
  assert.equal(sent.filter((m) => m.to === BOSS).length, 1);
});

test("Skip sends nothing to the colleague", async () => {
  const { bot, sent, lastDraft } = setup();
  await bot.handleWebhook(text(BOSS, "hi"));
  await bot.handleWebhook(tap(lastDraft().buttons[1].id));
  assert.equal(sent.filter((m) => m.to === BOSS).length, 0);
  assert.match(sent.at(-1).body, /Skipped/);
});

test("swipe-reply with own text sends that text; 'redo:' rewrites the draft", async () => {
  const { bot, sent, calls, lastDraft } = setup();
  await bot.handleWebhook(text(BOSS, "Meeting at 3?"));
  await bot.handleWebhook(text(OWNER, "redo: say yes, 3pm works", lastDraft().id));
  assert.equal(calls.at(-1).hint, "say yes, 3pm works");
  assert.match(lastDraft().body, /Draft \(say yes, 3pm works\)/);
  await bot.handleWebhook(text(OWNER, "Yes Sir, see you at 3", lastDraft().id));
  assert.deepEqual(sent.filter((m) => m.to === BOSS).map((m) => m.body), ["Yes Sir, see you at 3"]);
});

test("a second message from the same person replaces the waiting draft", async () => {
  const { bot, calls, store, lastDraft } = setup();
  await bot.handleWebhook(text(BOSS, "Are you there?"));
  const first = lastDraft();
  await bot.handleWebhook(text(BOSS, "Need the file"));
  assert.equal(calls.at(-1).text, "Are you there?\nNeed the file");
  const waiting = await store.listPending();
  assert.equal(waiting.length, 1);
  assert.notEqual(first.buttons[0].id, lastDraft().buttons[0].id);
});

test("owner's plain message lists waiting drafts; duplicates from Meta are ignored", async () => {
  const { bot, sent } = setup();
  const payload = text(BOSS, "hello");
  await bot.handleWebhook(payload);
  await bot.handleWebhook(payload); // Meta resend
  assert.equal(sent.length, 1);
  await bot.handleWebhook(text(OWNER, "list"));
  assert.match(sent.at(-2).body, /1 draft\(s\) waiting/);
  assert.equal(sent.at(-1).type, "buttons");
});

test("unknown numbers still get drafts; media messages alert the owner", async () => {
  const { bot, sent, calls } = setup();
  await bot.handleWebhook(text("923119999999", "hi, who is this?"));
  assert.equal(calls[0].from, "WA Name");
  assert.equal(calls[0].relation, undefined);
  await bot.handleWebhook(incoming(BOSS, { type: "audio", audio: { id: "a" } }));
  assert.match(sent.at(-1).body, /audio message/);
});

test("when the owner's 24h window is closed, the wake-up template is sent instead", async () => {
  const { bot, sent, store } = setup({ ownerWindowClosed: true, ownerTemplate: "draft_waiting" });
  await bot.handleWebhook(text(BOSS, "hi"));
  assert.deepEqual(sent.map((m) => m.type), ["template"]);
  assert.equal((await store.listPending()).length, 1); // draft kept for later
});

test("webhook payload parsing and signature check", () => {
  const [m] = extractMessages(text("923001234567", "  hi  ", "ctx.1"));
  assert.equal(m.text, "hi");
  assert.equal(m.contextId, "ctx.1");
  assert.deepEqual(extractMessages({ entry: [{ changes: [{ value: { statuses: [{}] } }] }] }), []);
  const raw = '{"a":1}';
  const sig = "sha256=" + crypto.createHmac("sha256", "s3cret").update(raw).digest("hex");
  assert.equal(validSignature(raw, sig, "s3cret"), true);
  assert.equal(validSignature(raw, "sha256=00", "s3cret"), false);
});
