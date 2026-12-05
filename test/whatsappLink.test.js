import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePhone, draftLinks } from "../src/whatsappLink.js";

test("normalizes phone numbers to digits with country code", () => {
  assert.equal(normalizePhone("+92 300-1234567"), "923001234567");
  assert.equal(normalizePhone("0092 300 1234567"), "923001234567");
  assert.equal(normalizePhone("Ahmed"), null);
  assert.equal(normalizePhone(""), null);
});

test("builds prefilled draft links with Urdu, emoji and & safely encoded", () => {
  const { app, web } = draftLinks("923001234567", "Noted Sir 👍 & ٹھیک ہے");
  assert.ok(app.startsWith("whatsapp://send?phone=923001234567&text="));
  assert.ok(web.startsWith("https://wa.me/923001234567?text="));
  const text = new URL(web).searchParams.get("text");
  assert.equal(text, "Noted Sir 👍 & ٹھیک ہے");
});
