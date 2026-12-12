// One-time setup: tells Calendly to send booking events to your Vercel app.
//   npm run calendly:subscribe
// Needs in .env: CALENDLY_TOKEN (Calendly → Integrations → API & Webhooks → Personal access token),
// CALENDLY_SIGNING_KEY (any long random secret, the same value as on Vercel) and APP_URL
// (e.g. https://your-project.vercel.app). Webhooks need a paid Calendly plan (Standard or higher).
import "dotenv/config";

const API = "https://api.calendly.com";
const token = process.env.CALENDLY_TOKEN?.trim();
const signingKey = process.env.CALENDLY_SIGNING_KEY?.trim();
const appUrl = process.env.APP_URL?.trim().replace(/\/+$/, "");

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

if (!token) fail("Add CALENDLY_TOKEN to .env (Calendly → Integrations → API & Webhooks → Generate new token).");
if (!signingKey || signingKey.length < 16) fail("Add CALENDLY_SIGNING_KEY to .env: a random secret of at least 16 characters. Put the same value on Vercel.");
if (!appUrl?.startsWith("https://")) fail("Add APP_URL to .env, e.g. https://your-project.vercel.app");

async function call(path, options = {}) {
  const res = await fetch(API + path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...options.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.message || data.title || res.statusText;
    if (res.status === 401) fail(`Calendly rejected the token (401): ${detail}`);
    if (res.status === 403) fail(`Calendly says this account can't use webhooks (403): ${detail}. Webhooks need a paid plan (Standard or higher).`);
    fail(`Calendly API error ${res.status}: ${detail}${data.details ? " " + JSON.stringify(data.details) : ""}`);
  }
  return data;
}

const url = `${appUrl}/api/calendly`;
const { resource: me } = await call("/users/me");
console.log(`Calendly account: ${me.name}`);

const q = new URLSearchParams({ organization: me.current_organization, user: me.uri, scope: "user" });
const existing = (await call(`/webhook_subscriptions?${q}`)).collection || [];
const old = existing.find((s) => s.callback_url === url);
if (old) {
  // Recreate it so Calendly uses the current signing key.
  await call(old.uri.replace(API, ""), { method: "DELETE" });
  console.log("Removed the old subscription for this URL.");
}

await call("/webhook_subscriptions", {
  method: "POST",
  body: JSON.stringify({
    url,
    events: ["invitee.created", "invitee.canceled"],
    organization: me.current_organization,
    user: me.uri,
    scope: "user",
    signing_key: signingKey,
  }),
});
console.log(`✔ Calendly will now send bookings and cancellations to ${url}`);
