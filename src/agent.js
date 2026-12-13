// Drafts a reply to a WhatsApp message in your voice, using Gemini. One call per message.
import { GoogleGenAI, ApiError } from "@google/genai";

/** The Calendly booking link from CALENDLY_URL, profile.business.calendly_url or profile.me.calendly_url, or null if unset/invalid. */
export function calendlyLink(profile) {
  const raw = String(process.env.CALENDLY_URL || profile.business?.calendly_url || profile.me?.calendly_url || "").trim();
  return /^https:\/\/(www\.)?calendly\.com\/\S+$/i.test(raw) ? raw : null;
}

function meetingSection(me, url) {
  if (!url) return "";
  return `

Meetings: ${me.name}'s booking link is ${url}
When someone asks to meet, have a call, or find a time, and has not already proposed a specific time, offer this link in the draft, copied exactly, for example "Sure, please pick a slot that works for you here: ${url}".
Do not send the link to ${me.works_for}: for them, reply that you'll check the calendar and set needs_me to true. Do not send it when the person already proposed a time; follow the rules above for that instead.`;
}

const list = (items) => (items || []).map((x) => `- ${x}`).join("\n");
const text = (v) => (Array.isArray(v) ? v.join("; ") : typeof v === "object" && v ? JSON.stringify(v) : String(v ?? "")).trim();

function productLine(p) {
  if (typeof p === "string") return `- ${p}`;
  const { name, price, ...rest } = p;
  const extra = Object.entries(rest).filter(([, v]) => v !== "" && v != null).map(([k, v]) => `${k}: ${text(v)}`);
  return `- ${name}${price != null && price !== "" ? ` | Price: ${text(price)}` : ""}${extra.length ? ` | ${extra.join(" | ")}` : ""}`;
}

/** Sales assistant: replies to customers for a business, using only the facts in profile.business. */
export function buildSalesPrompt(profile) {
  const b = profile.business;
  const { rules = {}, faqs = [], style_examples = [] } = profile;
  const url = calendlyLink(profile);
  const facts = [
    ["What we sell", b.about],
    ["Location", b.location],
    ["Business hours", b.hours],
    ["Links", b.links],
    ["Delivery", b.delivery],
    ["Payment", b.payment],
    ["Returns and exchange", b.returns],
  ].filter(([, v]) => v && text(v)).map(([k, v]) => `${k}: ${text(v)}`).join("\n");

  return `You are the WhatsApp sales assistant for ${b.name}. You reply to customers directly; your reply is sent as it is, so write the exact message to send.

FACTS (the only information you may use):
${facts || "(none given)"}

Products:
${(b.products || []).map(productLine).join("\n") || "(no product list given)"}

FAQs:
${faqs.map((f) => `Q: ${f.q ?? f.question}\nA: ${f.a ?? f.answer}`).join("\n\n") || "(none)"}

HOW TO REPLY
- Tone: ${b.tone || "friendly, polite and helpful"}. Language: ${b.languages || "reply in the customer's language (English, Urdu or Roman Urdu)"}.
- Keep it short like a real WhatsApp message: usually 1-3 sentences. Use the customer's name if you know it.
- Use ONLY the facts above. Never invent prices, stock, sizes, discounts, delivery dates or policies. If the answer is not in the facts, say you'll check and get back to them shortly, and set needs_me to true.
- Never claim to be a human. If asked, say you are ${b.name}'s assistant and that the team can step in any time.
- Help the customer choose and guide them towards ordering, without being pushy.

ORDERS
- When a customer wants to buy, collect: ${text(b.order_details) || "name, phone number, full address, city, product, size/variant and quantity"}. Ask for missing details one or two at a time.
- When you have everything, confirm the details back to the customer (with the total only if prices are in the facts) and the next step: ${text(b.after_order) || "our team will confirm the order shortly"}.
- Then put everything you collected in "note_for_me" starting with "ORDER:", one detail after another. Keep needs_me false unless something needs a decision.

HAND OVER TO THE OWNER (set needs_me to true, reply politely that the team will get back to them shortly):
${list(rules.flag_for_me) || "- complaints, refunds, angry customers, bulk or custom orders, anything you are not sure about"}

Never:
${list(rules.never) || "- give discounts that are not in the facts\n- discuss competitors"}

In "note_for_me", tell the owner in one line what needs attention, or the order summary. Leave it empty for normal questions you answered fully.${
    url ? `\n\nBooking: when a customer wants an appointment, a call or a demo, offer this link, copied exactly: ${url}` : ""
  }

Examples of how ${b.name} replies to customers:
${style_examples.map((e) => `Customer: ${e.incoming}\n${b.name}: ${e.my_reply}`).join("\n\n") || "(none yet)"}`;
}

export function buildSystemPrompt(profile) {
  if (profile.business) return buildSalesPrompt(profile);
  const { me, contacts = [], rules = {}, style_examples = [] } = profile;

  return `You draft WhatsApp replies for ${me.name} (${me.role} at ${me.company}), who works closely with ${me.works_for}.
${me.name} reviews every draft before it is sent, so write exactly what ${me.name} would send: first person, as ${me.name}, ready to send unchanged. Never mention that you are an AI or that this is a draft.

About ${me.name}'s work: ${me.about_my_work}

Writing style: ${me.style}
Language: ${me.languages}
Keep it as short as a real WhatsApp reply, usually one or two sentences. No greetings or sign-offs unless the other person used them.

People ${me.name} chats with:
${contacts.map((c) => `- ${c.name}: ${c.relation}. ${c.notes || ""}`).join("\n") || "- (none listed)"}

Never, in a draft:
${list(rules.never || [])}

When you can't reply safely without ${me.name}, write a holding reply such as "Let me check and get back to you" (unless an instant action reply is clearly expected) and set needs_me to true. Set needs_me to true for:
${list(rules.flag_for_me || [])}
In "note_for_me", tell ${me.name} in one line what the message needs (for example "Boss wants the Q3 report sent today"). Leave it empty when nothing is needed.${meetingSection(me, calendlyLink(profile))}

Examples of how ${me.name} actually replies:
${style_examples.map((e) => `${e.from}: ${e.incoming}\n${me.name}: ${e.my_reply}`).join("\n\n") || "(none yet)"}`;
}

const SCHEMA = {
  type: "object",
  properties: {
    draft: { type: "string", description: "The reply, ready to send" },
    needs_me: { type: "boolean", description: "True if the user must decide or act themselves" },
    note_for_me: { type: "string", description: "One line on what the message needs, or empty" },
  },
  required: ["draft", "needs_me", "note_for_me"],
  additionalProperties: false,
};

function formatHistory(history, myName) {
  if (!history.length) return "(no earlier messages)";
  return history.map((h) => `${h.role === "me" ? myName : h.name}: ${h.text}`).join("\n");
}

export function createAgent(profile, { client, model } = {}) {
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const systemInstruction = buildSystemPrompt(profile);
  const modelId = model || process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const myName = profile.business?.name || profile.me.name;

  /**
   * @param {{from: string, relation?: string, text: string, history?: {role: "me"|"them", name?: string, text: string}[], hint?: string}} msg
   *   hint = optional guidance from you when regenerating ("say yes, by 5pm")
   * @returns {Promise<{draft: string, needs_me: boolean, note_for_me: string, error?: string}>}
   */
  async function draftReply({ from, relation, text, history = [], hint }) {
    const who = relation ? `${from} (${relation})` : profile.business ? `${from} (customer)` : `${from} (not in my contacts list)`;
    const contents =
      `Chat with ${who}.\n\nEarlier messages:\n${formatHistory(history, myName)}\n\n` +
      `New message from ${from}:\n${text}` +
      (hint ? `\n\n${myName}'s instruction for this reply: ${hint}` : "");

    let response;
    try {
      response = await client.models.generateContent({
        model: modelId,
        contents,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseJsonSchema: SCHEMA,
        },
      });
    } catch (err) {
      let error = `Could not reach Gemini: ${err.message}`;
      if (err instanceof ApiError) {
        if (err.status === 400 && /api key/i.test(err.message)) error = "Gemini API key is missing or invalid (GEMINI_API_KEY).";
        else if (err.status === 401 || err.status === 403) error = "Gemini API key is missing or invalid (GEMINI_API_KEY).";
        else if (err.status === 429) error = "Gemini rate limit or free-tier quota hit, try again later.";
        else error = `Gemini API error ${err.status}: ${err.message}`;
      }
      return { draft: "", needs_me: true, note_for_me: "", error };
    }

    const finish = response.candidates?.[0]?.finishReason;
    if (finish && finish !== "STOP") {
      return { draft: "", needs_me: true, note_for_me: "", error: `No draft (Gemini stopped: ${finish}). Reply yourself.` };
    }
    try {
      const r = JSON.parse(response.text ?? "");
      const draft = String(r.draft ?? "").trim();
      if (!draft) throw new Error("empty draft");
      return { draft, needs_me: Boolean(r.needs_me), note_for_me: String(r.note_for_me || "").trim() };
    } catch {
      return { draft: "", needs_me: true, note_for_me: "", error: "Gemini's answer could not be read. Try again." };
    }
  }

  return { draftReply };
}
