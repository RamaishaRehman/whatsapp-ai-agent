// Calendly booking alerts: checks Calendly's webhook signature and turns a booking event into a WhatsApp message.
import crypto from "node:crypto";

const TOLERANCE_SEC = 5 * 60; // reject signed requests older than this (replay protection)

/**
 * Calendly signs each webhook: header "Calendly-Webhook-Signature: t=<unix>,v1=<hex>",
 * where v1 = HMAC-SHA256(signingKey, `${t}.${rawBody}`).
 */
export function validCalendlySignature(raw, header, key, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = Object.fromEntries(
    String(header || "").split(",").map((p) => p.trim().split("=", 2)).filter((p) => p.length === 2)
  );
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isFinite(t) || Math.abs(nowSec - t) > TOLERANCE_SEC) return false;
  const expected = crypto.createHmac("sha256", key).update(`${parts.t}.${raw}`).digest("hex");
  const a = Buffer.from(parts.v1);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function when(iso, timeZone) {
  if (!iso) return "time not given";
  const opts = { timeZone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true };
  try {
    return new Intl.DateTimeFormat("en-GB", opts).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(new Date(iso)) + " UTC";
  }
}

function where(location) {
  if (!location) return "";
  const place = location.join_url || location.location || "";
  const kind = { zoom: "Zoom", google_conference: "Google Meet", microsoft_teams_conference: "Teams", outbound_call: "Phone call", inbound_call: "Phone call", physical: "In person" }[location.type];
  return [kind, place].filter(Boolean).join(": ");
}

/**
 * Builds the WhatsApp alert for a Calendly webhook body, or returns null for events that need no alert.
 * @returns {{key: string, text: string} | null}  key is used to ignore Calendly's retries
 */
export function bookingAlert(body, timeZone = "UTC") {
  const event = body?.event;
  const p = body?.payload;
  if (!p || !["invitee.created", "invitee.canceled"].includes(event)) return null;
  // A reschedule arrives as "canceled (rescheduled: true)" followed by "created" for the new time: alert once, on the second.
  if (event === "invitee.canceled" && p.rescheduled) return null;

  const ev = p.scheduled_event || {};
  const who = [p.name, p.email && `(${p.email})`].filter(Boolean).join(" ") || "Someone";
  const lines = [];

  if (event === "invitee.created") {
    lines.push(p.old_invitee ? "🔁 *Meeting rescheduled*" : "📅 *New booking*");
    lines.push(`👤 ${who}`);
    if (ev.name) lines.push(`📝 ${ev.name}`);
    lines.push(`🕒 ${when(ev.start_time, timeZone)}`);
    const loc = where(ev.location);
    if (loc) lines.push(`📍 ${loc}`);
    const answers = (p.questions_and_answers || []).filter((q) => q.answer);
    for (const q of answers.slice(0, 3)) lines.push(`❓ ${q.question}: ${q.answer}`);
  } else {
    lines.push("❌ *Booking canceled*");
    lines.push(`👤 ${who}`);
    if (ev.name) lines.push(`📝 ${ev.name}`);
    lines.push(`🕒 was ${when(ev.start_time, timeZone)}`);
    const reason = p.cancellation?.reason;
    if (reason) lines.push(`💬 Reason: ${reason}`);
  }

  return { key: `calendly:${event}:${p.uri || ev.uri || ev.start_time}`, text: lines.join("\n") };
}
