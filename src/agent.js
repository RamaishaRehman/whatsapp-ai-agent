// Drafts a reply to a WhatsApp message in your voice, using Gemini. One call per message.
import { GoogleGenAI, ApiError } from "@google/genai";

/** The Calendly booking link from CALENDLY_URL or profile.me.calendly_url, or null if unset/invalid. */
export function calendlyLink(profile) {
  const raw = String(process.env.CALENDLY_URL || profile.me?.calendly_url || "").trim();
  return /^https:\/\/(www\.)?calendly\.com\/\S+$/i.test(raw) ? raw : null;
}

function meetingSection(me, url) {
  if (!url) return "";
  return `

Meetings: ${me.name}'s booking link is ${url}
When someone asks to meet, have a call, or find a time, and has not already proposed a specific time, offer this link in the draft, copied exactly, for example "Sure, please pick a slot that works for you here: ${url}".
Do not send the link to ${me.works_for}: for them, reply that you'll check the calendar and set needs_me to true. Do not send it when the person already proposed a time; follow the rules above for that instead.`;
}

export function buildSystemPrompt(profile) {
  const { me, contacts = [], rules = {}, style_examples = [] } = profile;
  const list = (items) => items.map((x) => `- ${x}`).join("\n");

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
  const myName = profile.me.name;

  /**
   * @param {{from: string, relation?: string, text: string, history?: {role: "me"|"them", name?: string, text: string}[], hint?: string}} msg
   *   hint = optional guidance from you when regenerating ("say yes, by 5pm")
   * @returns {Promise<{draft: string, needs_me: boolean, note_for_me: string, error?: string}>}
   */
  async function draftReply({ from, relation, text, history = [], hint }) {
    const who = relation ? `${from} (${relation})` : `${from} (not in my contacts list)`;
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
