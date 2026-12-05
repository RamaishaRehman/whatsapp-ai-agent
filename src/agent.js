// Drafts a reply to a WhatsApp message in your voice. One Claude call per message.
import Anthropic from "@anthropic-ai/sdk";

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
In "note_for_me", tell ${me.name} in one line what the message needs (for example "Boss wants the Q3 report sent today"). Leave it empty when nothing is needed.

Examples of how ${me.name} actually replies:
${style_examples.map((e) => `${e.from}: ${e.incoming}\n${me.name}: ${e.my_reply}`).join("\n\n") || "(none yet)"}`;
}

const SCHEMA = {
  type: "object",
  properties: {
    draft: { type: "string" },
    needs_me: { type: "boolean" },
    note_for_me: { type: "string" },
  },
  required: ["draft", "needs_me", "note_for_me"],
  additionalProperties: false,
};

function formatHistory(history, myName) {
  if (!history.length) return "(no earlier messages)";
  return history.map((h) => `${h.role === "me" ? myName : h.name}: ${h.text}`).join("\n");
}

export function createAgent(profile, { client, model } = {}) {
  client ??= new Anthropic();
  const system = buildSystemPrompt(profile);
  const modelId = model || process.env.CLAUDE_MODEL || "claude-opus-5-5";
  const myName = profile.me.name;

  /**
   * @param {{from: string, text: string, history?: {role: "me"|"them", name?: string, text: string}[], hint?: string}} msg
   *   hint = optional guidance from you when regenerating ("say yes, by 5pm")
   * @returns {Promise<{draft: string, needs_me: boolean, note_for_me: string, error?: string}>}
   */
  async function draftReply({ from, text, history = [], hint }) {
    const contact = profile.contacts?.find((c) => c.name.toLowerCase() === from.toLowerCase());
    const who = contact ? `${from} (${contact.relation})` : `${from} (not in my contacts list)`;
    const content =
      `Chat with ${who}.\n\nEarlier messages:\n${formatHistory(history, myName)}\n\n` +
      `New message from ${from}:\n${text}` +
      (hint ? `\n\n${myName}'s instruction for this reply: ${hint}` : "");

    let response;
    try {
      response = await client.beta.messages.create({
        model: modelId,
        max_tokens: 4000,
        // If a safety classifier declines, the API retries on Anthropic's recommended fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content }],
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      });
    } catch (err) {
      let error = `Could not reach Claude: ${err.message}`;
      if (err instanceof Anthropic.AuthenticationError) error = "Claude API key is missing or invalid (ANTHROPIC_API_KEY in .env).";
      else if (err instanceof Anthropic.RateLimitError) error = "Claude rate limit hit, try again in a minute.";
      else if (err instanceof Anthropic.APIError) error = `Claude API error ${err.status}: ${err.message}`;
      return { draft: "", needs_me: true, note_for_me: "", error };
    }

    if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
      return { draft: "", needs_me: true, note_for_me: "", error: `No draft (stop_reason=${response.stop_reason}). Reply yourself.` };
    }
    const block = response.content.find((b) => b.type === "text");
    try {
      const r = JSON.parse(block?.text ?? "");
      return { draft: String(r.draft).trim(), needs_me: Boolean(r.needs_me), note_for_me: String(r.note_for_me || "").trim() };
    } catch {
      return { draft: "", needs_me: true, note_for_me: "", error: "Claude's answer could not be read. Try again." };
    }
  }

  return { draftReply };
}
