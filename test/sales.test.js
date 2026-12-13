import { test } from "node:test";
import assert from "node:assert/strict";
import { createBot } from "../src/bot.js";
import { memoryStore } from "../src/store.js";
import { buildSystemPrompt, createAgent } from "../src/agent.js";

const OWNER = "923330000000";
const CUSTOMER = "923451112233";

const salesProfile = {
  me: { name: "Glow Store" },
  business: {
    name: "Glow Store",
    about: "Handmade skincare",
    delivery: "All Pakistan, Rs 250, 3-5 days",
    payment: ["COD", "JazzCash"],
    products: [{ name: "Vitamin C Serum", price: "Rs 1,800", size: "30ml", in_stock: true }, "Gift box - Rs 500"],
  },
  faqs: [{ q: "Is it for oily skin?", a: "Yes, all skin types." }],
  rules: { flag_for_me: ["refunds"], never: ["give discounts"] },
  style_examples: [{ incoming: "price?", my_reply: "Rs 1,800 only 😊" }],
  contacts: [],
};

const msg = (from, body, extra = {}) => ({
  entry: [{ changes: [{ value: { messages: [{ id: `w${Math.random()}`, from, type: "text", text: { body }, ...extra }] } }] }],
});

function setup(results) {
  const sent = [];
  let i = 0;
  const whatsapp = {
    markRead: async () => {},
    sendText: async (to, body) => { sent.push({ to, body }); return `id${++i}`; },
    sendButtons: async (to, body, buttons) => { sent.push({ to, body, buttons }); return `id${++i}`; },
    sendTemplate: async () => "t",
  };
  const queue = [...results];
  const agent = { draftReply: async () => queue.shift() };
  const store = memoryStore();
  const bot = createBot({ agent, whatsapp, store, profile: salesProfile, ownerPhone: OWNER, autoReply: true });
  return { bot, sent, store };
}

test("sales prompt uses only the business facts, products, FAQs and never claims to be human", () => {
  const s = buildSystemPrompt(salesProfile);
  assert.match(s, /sales assistant for Glow Store/);
  assert.match(s, /Vitamin C Serum \| Price: Rs 1,800 \| size: 30ml \| in_stock: true/);
  assert.match(s, /Gift box - Rs 500/);
  assert.match(s, /Payment: COD; JazzCash/);
  assert.match(s, /Q: Is it for oily skin\?\nA: Yes, all skin types\./);
  assert.match(s, /Never invent prices/);
  assert.match(s, /Never claim to be a human/);
  assert.match(s, /- refunds/);
  assert.match(s, /Customer: price\?\nGlow Store: Rs 1,800 only/);
});

test("sales agent labels unknown senders as customers", async () => {
  const calls = [];
  const client = { models: { generateContent: async (r) => { calls.push(r); return { text: '{"draft":"Hi","needs_me":false,"note_for_me":""}', candidates: [{ finishReason: "STOP" }] }; } } };
  await createAgent(salesProfile, { client }).draftReply({ from: "Ayesha", text: "price?" });
  assert.match(calls[0].contents, /Ayesha \(customer\)/);
});

test("auto mode: a normal question is answered directly and the owner is not disturbed", async () => {
  const { bot, sent, store } = setup([{ draft: "Rs 1,800 only 😊", needs_me: false, note_for_me: "" }]);
  await bot.handleWebhook(msg(CUSTOMER, "price?"));
  assert.deepEqual(sent, [{ to: CUSTOMER, body: "Rs 1,800 only 😊" }]);
  assert.equal((await store.getHistory(CUSTOMER)).at(-1).text, "Rs 1,800 only 😊");
});

test("auto mode: a finished order is confirmed to the customer and sent to the owner", async () => {
  const { bot, sent } = setup([{ draft: "Order confirmed! Total Rs 2,050.", needs_me: false, note_for_me: "ORDER: Ayesha, Lahore, 1x Serum, Rs 2,050, COD" }]);
  await bot.handleWebhook(msg(CUSTOMER, "yes confirm"));
  assert.equal(sent[0].to, CUSTOMER);
  assert.equal(sent[1].to, OWNER);
  assert.match(sent[1].body, /🛒 .*ORDER: Ayesha/);
});

test("auto mode: hand-over replies politely, alerts the owner, then stays quiet until the owner answers", async () => {
  const { bot, sent, store } = setup([
    { draft: "Sorry about that! Our team will get back to you shortly.", needs_me: true, note_for_me: "Wants a refund" },
    { draft: "should not be sent", needs_me: false, note_for_me: "" },
  ]);
  await bot.handleWebhook(msg(CUSTOMER, "I want a refund"));
  assert.equal(sent[0].to, CUSTOMER);
  assert.equal(sent[1].to, OWNER);
  assert.match(sent[1].body, /needs you/);
  assert.deepEqual(sent[1].buttons.map((b) => b.title), ["✔️ Done"]);

  // Customer writes again: forwarded to the owner, no auto reply.
  await bot.handleWebhook(msg(CUSTOMER, "hello??"));
  assert.equal(sent.length, 3);
  assert.equal(sent[2].to, OWNER);
  assert.match(sent[2].body, /waiting for you\): hello\?\?/);

  // Owner swipe-replies with their own answer: it goes to the customer and the bot resumes.
  await bot.handleWebhook(msg(OWNER, "Refund sent to your JazzCash", { context: { id: "id3" } }));
  assert.deepEqual(sent[3], { to: CUSTOMER, body: "Refund sent to your JazzCash" });
  assert.equal(await store.pendingForContact(CUSTOMER), null);
});

test("auto mode: tapping Done closes the hand-over", async () => {
  const { bot, sent, store } = setup([{ draft: "Team will reply soon", needs_me: true, note_for_me: "Bulk order" }]);
  await bot.handleWebhook(msg(CUSTOMER, "I need 200 pieces"));
  const done = sent[1].buttons[0].id;
  await bot.handleWebhook({ entry: [{ changes: [{ value: { messages: [{ id: "b1", from: OWNER, type: "interactive", interactive: { type: "button_reply", button_reply: { id: done, title: "Done" } } }] } }] }] });
  assert.match(sent.at(-1).body, /will answer .* again/);
  assert.equal(await store.pendingForContact(CUSTOMER), null);
});
