import { test } from "node:test";
import assert from "node:assert/strict";
import { extractMessages } from "../src/bot.js";
import { createWhatsApp, isBsuid } from "../src/whatsapp.js";

const BSUID = "US.13491208655302741918";

test("message from a username user without a phone number uses the BSUID", () => {
  const [m] = extractMessages({ entry: [{ changes: [{ value: {
    contacts: [{ profile: { name: "Sheena" }, user_id: BSUID }],
    messages: [{ from_user_id: BSUID, id: "wamid.x", type: "text", text: { body: "hi" } }],
  } }] }] });
  assert.equal(m.from, BSUID);
  assert.equal(m.profileName, "Sheena");
});

test("phone number is preferred when Meta sends both", () => {
  const [m] = extractMessages({ entry: [{ changes: [{ value: {
    contacts: [{ profile: { name: "Ali" }, wa_id: "16505551234", user_id: BSUID }],
    messages: [{ from: "16505551234", from_user_id: BSUID, id: "wamid.y", type: "text", text: { body: "hi" } }],
  } }] }] });
  assert.equal(m.from, "16505551234");
});

test("replies go in `recipient` for a BSUID and in `to` for a phone number", async () => {
  const bodies = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messages: [{ id: "wamid.out" }] }), { status: 200 });
  };
  try {
    const wa = createWhatsApp({ token: "t", phoneNumberId: "1", dryRun: false });
    await wa.sendText(BSUID, "hello");
    await wa.sendText("923001234567", "hello");
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(bodies[0].recipient, BSUID);
  assert.equal(bodies[0].recipient_type, "individual");
  assert.equal(bodies[0].to, undefined);
  assert.equal(bodies[1].to, "923001234567");
  assert.equal(bodies[1].recipient, undefined);
  assert.equal(isBsuid("US.ENT.11815799212886844830"), true);
  assert.equal(isBsuid("923001234567"), false);
});
