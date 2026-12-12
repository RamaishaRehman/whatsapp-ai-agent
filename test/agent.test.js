import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadProfile } from "../src/profile.js";
import { createAgent, buildSystemPrompt, calendlyLink } from "../src/agent.js";
import { createHistory } from "../src/history.js";

const profile = loadProfile("profile.json");

function stubGemini(result, finishReason = "STOP") {
  const calls = [];
  return {
    calls,
    models: {
      generateContent: async (req) => {
        calls.push(req);
        return { text: result ? JSON.stringify(result) : undefined, candidates: [{ finishReason }] };
      },
    },
  };
}

test("system prompt carries persona, rules, contacts and style examples", () => {
  const s = buildSystemPrompt(profile);
  assert.match(s, /Your Name/);
  assert.match(s, /Agree to a deadline/);
  assert.match(s, /My boss/);
  assert.match(s, /Sure Sir, sending it right away\./);
});

test("Calendly link is offered for meeting requests only when CALENDLY_URL is a valid link", () => {
  delete process.env.CALENDLY_URL;
  assert.doesNotMatch(buildSystemPrompt(profile), /booking link/);
  process.env.CALENDLY_URL = "not a link";
  assert.equal(calendlyLink(profile), null);
  process.env.CALENDLY_URL = " https://calendly.com/someone/30min ";
  assert.equal(calendlyLink(profile), "https://calendly.com/someone/30min");
  const s = buildSystemPrompt(profile);
  assert.match(s, /booking link is https:\/\/calendly\.com\/someone\/30min/);
  assert.match(s, /Do not send the link to Your boss's name/);
  delete process.env.CALENDLY_URL;
});

test("asks Gemini for JSON with a schema and returns the draft", async () => {
  const client = stubGemini({ draft: "Noted Sir 👍", needs_me: true, note_for_me: "Boss wants report today" });
  const r = await createAgent(profile, { client }).draftReply({
    from: "Boss",
    relation: "My boss",
    text: "send the report today",
    history: [{ role: "them", name: "Boss", text: "hi" }, { role: "me", text: "Yes Sir?" }],
    hint: "say by 5pm",
  });
  assert.deepEqual(r, { draft: "Noted Sir 👍", needs_me: true, note_for_me: "Boss wants report today" });
  const req = client.calls[0];
  assert.equal(req.model, "gemini-3.8-flash");
  assert.equal(req.config.responseMimeType, "application/json");
  assert.deepEqual(req.config.responseJsonSchema.required, ["draft", "needs_me", "note_for_me"]);
  assert.match(req.config.systemInstruction, /Your Name/);
  assert.match(req.contents, /Boss \(My boss\)/);
  assert.match(req.contents, /Your Name: Yes Sir\?/);
  assert.match(req.contents, /instruction for this reply: say by 5pm/);
});

test("GEMINI_MODEL overrides the model", async () => {
  process.env.GEMINI_MODEL = "gemini-test-model";
  const client = stubGemini({ draft: "Hi", needs_me: false, note_for_me: "" });
  await createAgent(profile, { client }).draftReply({ from: "X", text: "hi" });
  delete process.env.GEMINI_MODEL;
  assert.equal(client.calls[0].model, "gemini-test-model");
  assert.match(client.calls[0].contents, /not in my contacts list/);
});

test("safety stop, empty output and API failure return an error, never a draft", async () => {
  const r1 = await createAgent(profile, { client: stubGemini({ draft: "x" }, "SAFETY") }).draftReply({ from: "X", text: "hi" });
  assert.match(r1.error, /SAFETY/);
  const r2 = await createAgent(profile, { client: stubGemini(null) }).draftReply({ from: "X", text: "hi" });
  assert.ok(r2.error);
  const failing = { models: { generateContent: async () => { throw new Error("offline"); } } };
  const r3 = await createAgent(profile, { client: failing }).draftReply({ from: "X", text: "hi" });
  assert.match(r3.error, /offline/);
  assert.equal(r3.draft, "");
});

test("paste-mode history persists per person and keeps the last 20", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wa-")), "h.json");
  const h = createHistory(file);
  for (let i = 0; i < 25; i++) h.add("Ali", { role: "them", name: "Ali", text: `m${i}` });
  const reloaded = createHistory(file);
  assert.equal(reloaded.get("ali").length, 20);
  assert.equal(reloaded.get("ALI")[19].text, "m24");
});
