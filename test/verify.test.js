import { test } from "node:test";
import assert from "node:assert/strict";
import { handleVerify } from "../src/app.js";

const url = (token, mode = "subscribe") =>
  `https://example.com/api/webhook?hub.mode=${mode}&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=12345`;

test("verify: matching token echoes the challenge, ignoring stray spaces", async () => {
  process.env.WEBHOOK_VERIFY_TOKEN = " secret123 \n";
  const res = handleVerify(new Request(url("secret123")));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "12345");
});

test("verify: wrong token, wrong mode or unset token is rejected", () => {
  process.env.WEBHOOK_VERIFY_TOKEN = "secret123";
  assert.equal(handleVerify(new Request(url("nope"))).status, 403);
  assert.equal(handleVerify(new Request(url("secret123", "other"))).status, 403);
  delete process.env.WEBHOOK_VERIFY_TOKEN;
  assert.equal(handleVerify(new Request(url(""))).status, 403);
});
