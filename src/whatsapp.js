// Sends messages from the business number through Meta's WhatsApp Cloud API.
const GRAPH_VERSION = "v21.0";

export class WhatsAppError extends Error {
  constructor(status, body) {
    const err = body?.error ?? {};
    super(`WhatsApp API ${status}: ${err.message || JSON.stringify(body)}`);
    this.status = status;
    this.code = err.code; // 131047 = more than 24h since that person last messaged the business number
  }
  get windowClosed() {
    return this.code === 131047;
  }
}

/** A business-scoped user ID such as "US.13491208655302741918" (used instead of a phone number for some users). */
export const isBsuid = (id) => /^[A-Z]{2}\.[A-Z0-9.]+$/.test(String(id));

/** Phone numbers go in `to`; BSUIDs go in `recipient` (Meta's rule for users without a visible number). */
const address = (id) => (isBsuid(id) ? { recipient_type: "individual", recipient: id } : { to: id });

export function createWhatsApp({
  token = process.env.WHATSAPP_TOKEN,
  phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID,
  dryRun = process.env.DRY_RUN === "true",
} = {}) {
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`;

  /** @returns {Promise<string|null>} id of the sent message */
  async function post(body) {
    if (dryRun) {
      console.log("[whatsapp:dry-run]", JSON.stringify(body));
      return `dry-${Math.random().toString(36).slice(2, 10)}`;
    }
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new WhatsAppError(res.status, data);
    return data.messages?.[0]?.id ?? null;
  }

  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

  return {
    sendText: (to, text) => post({ ...address(to), type: "text", text: { body: clip(text, 4096) } }),

    /** Message with up to 3 tap buttons. buttons = [{id, title}] */
    sendButtons: (to, body, buttons, footer) =>
      post({
        ...address(to),
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: clip(body, 1024) },
          ...(footer ? { footer: { text: clip(footer, 60) } } : {}),
          action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id, title: clip(b.title, 20) } })) },
        },
      }),

    /** Pre-approved template, the only thing WhatsApp lets you send after 24h of silence. */
    sendTemplate: (to, name, language = "en") => post({ ...address(to), type: "template", template: { name, language: { code: language } } }),

    markRead: (messageId) => post({ status: "read", message_id: messageId }),
  };
}
