import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadProfile } from "../src/profile.js";
import { createAgent, buildSystemPrompt } from "../src/agent.js";
import { createHistory } from "../src/history.js";

const profile = loadProfile("profile.json");

function stubClient(result, stop_reason = "end_turn") {
  const calls = [];
  const content = result ? [{ type: "text", text: JSON.stringify(result) }] : [];
  return { calls, beta: { messages: { create: async (req) => (calls.push(req), { stop_reason, content }) } } };
}

test("system prompt carries persona, rules, contacts and style examples", () => {
  const s = buildSystemPrompt(profile);
  assert.match(s, /Your Name/);
  assert.match(s, /Agree to a deadline/);
  assert.match(s, /My boss/);
  assert.match(s, /Sure Sir, sending it right away\./);
});

test("drafts a reply and passes contact, history and hint", async () => {
  const client = stubClient({ draft: "Noted Sir 👍", needs_me: true, note_for_me: "Boss wants report today" });
  const agent = createAgent(profile, { client });
  const r = await agent.draftReply({
    from: "Boss's name as saved in WhatsApp",
    text: "send the report today",
    history: [{ role: "them", name: "Boss", text: "hi" }, { role: "me", text: "Yes Sir?" }],
    hint: "say by 5pm",
  });
  assert.deepEqual(r, { draft: "Noted Sir 👍", needs_me: true, note_for_me: "Boss wants report today" });
  const req = client.calls[0];
  assert.equal(req.model, "claude-opus-5-5");
  assert.equal(req.output_config.format.type, "json_schema");
  assert.match(req.messages[0].content, /\(My boss\)/);
  assert.match(req.messages[0].content, /Your Name: Yes Sir\?/);
  assert.match(req.messages[0].content, /instruction for this reply: say by 5pm/);
});

test("unknown sender is marked as not in contacts", async () => {
  const client = stubClient({ draft: "Hi!", needs_me: false, note_for_me: "" });
  await createAgent(profile, { client }).draftReply({ from: "Random", text: "hi" });
  assert.match(client.calls[0].messages[0].content, /not in my contacts list/);
});

test("refusal and API failure return an error, never a draft", async () => {
  const r1 = await createAgent(profile, { client: stubClient(null, "refusal") }).draftReply({ from: "X", text: "hi" });
  assert.ok(r1.error);
  assert.equal(r1.draft, "");
  const failing = { beta: { messages: { create: async () => { throw new Error("offline"); } } } };
  const r2 = await createAgent(profile, { client: failing }).draftReply({ from: "X", text: "hi" });
  assert.match(r2.error, /offline/);
});

test("history persists per person and keeps the last 20", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wa-")), "h.json");
  const h = createHistory(file);
  for (let i = 0; i < 25; i++) h.add("Ali", { role: "them", name: "Ali", text: `m${i}` });
  const reloaded = createHistory(file);
  assert.equal(reloaded.get("ali").length, 20);
  assert.equal(reloaded.get("ALI")[19].text, "m24");
  reloaded.clear("Ali");
  assert.deepEqual(createHistory(file).get("Ali"), []);
});
