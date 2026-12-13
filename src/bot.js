// The assistant's brain on the business number:
//  - a colleague messages  -> Gemini drafts a reply -> the draft goes to YOUR personal WhatsApp
//  - you tap Send / Skip, or swipe-reply with your own text or "redo: ..." -> the bot acts
import crypto from "node:crypto";
import { normalizePhone } from "./whatsappLink.js";
import { findContact } from "./profile.js";
import { isBsuid } from "./whatsapp.js";

const HELP =
  "Tap *Send* or *Skip* under a draft.\n" +
  "Swipe-reply to a draft with your own text to send that instead, " +
  "or with *redo: <instruction>* to rewrite it (e.g. \"redo: say yes, 3pm\").\n" +
  "Send *list* to see drafts still waiting.";

/**
 * autoReply = false: every draft waits for your Send/Skip (assistant for colleagues).
 * autoReply = true: replies go straight to the person (sales assistant, 24/7); you only get orders and
 * chats it hands over to you. While a chat is handed over, the bot stays quiet in it until you answer or tap Done.
 */
export function createBot({ agent, whatsapp, store, profile, ownerPhone, ownerTemplate, ownerTemplateLang, autoReply = false }) {
  const owner = normalizePhone(ownerPhone);
  if (!owner) throw new Error("OWNER_PHONE (your personal number) is required");

  /** Handles one webhook payload from Meta. */
  async function handleWebhook(body) {
    for (const msg of extractMessages(body)) {
      if (!(await store.firstTime(msg.id))) continue; // Meta resends sometimes
      try {
        if (msg.from === owner) await handleOwner(msg);
        else await handleColleague(msg);
      } catch (err) {
        console.error(`[bot] failed on message ${msg.id} from ${msg.from}:`, err);
      }
    }
  }

  // ---------- messages from colleagues ----------

  async function handleColleague(msg) {
    await whatsapp.markRead(msg.id).catch(() => {});
    const contact = findContact(profile, { phone: msg.from });
    const name = contact?.name || msg.profileName || (isBsuid(msg.from) ? "Unknown contact" : `+${msg.from}`);

    if (!msg.text) {
      await notifyOwner(`📎 *${name}* sent a ${msg.type} message. Please reply to them yourself.`);
      return;
    }

    const history = await store.getHistory(msg.from);
    await store.addHistory(msg.from, { role: "them", name, text: msg.text });

    // A newer message replaces any draft still waiting for this person.
    const old = await store.pendingForContact(msg.from);

    // Auto mode: if this chat is handed over to you, pass the message on and stay quiet.
    if (autoReply && old?.handover) {
      const updated = { ...old, text: `${old.text}\n${msg.text}` };
      await store.savePending(updated);
      const id = await sendToOwner(() => whatsapp.sendText(owner, `💬 *${name}* (waiting for you): ${msg.text}\n\nSwipe-reply to answer.`));
      if (id) await store.linkOwnerMessage(id, updated.id);
      return;
    }

    const text = old ? `${old.text}\n${msg.text}` : msg.text;
    if (old) await store.deletePending(old.id);

    const result = await agent.draftReply({ from: name, relation: contact?.relation, text, history });
    if (result.error) {
      await notifyOwner(`💬 *${name}*: ${text}\n\n⚠️ Couldn't draft a reply: ${result.error} Please reply yourself.`);
      return;
    }
    if (autoReply) return autoSend({ to: msg.from, name, relation: contact?.relation, text, result });
    const pending = {
      id: crypto.randomBytes(4).toString("hex"),
      to: msg.from,
      name,
      relation: contact?.relation,
      text,
      draft: result.draft,
      note: result.needs_me ? result.note_for_me || "Needs your attention" : "",
      createdAt: Date.now(),
    };
    await store.savePending(pending);
    await showDraft(pending);
  }

  /** Auto mode: send the reply now; tell you about orders and hand-overs. */
  async function autoSend({ to, name, relation, text, result }) {
    await whatsapp.sendText(to, result.draft);
    await store.addHistory(to, { role: "me", text: result.draft });

    if (result.needs_me) {
      const p = {
        id: crypto.randomBytes(4).toString("hex"),
        to, name, relation, text,
        draft: result.draft,
        note: result.note_for_me || "Needs your attention",
        handover: true,
        createdAt: Date.now(),
      };
      await store.savePending(p);
      await showDraft(p);
    } else if (result.note_for_me) {
      const icon = /^ORDER:/i.test(result.note_for_me) ? "🛒" : "ℹ️";
      await alertOwner(`${icon} *${name}*: ${result.note_for_me}`);
    }
  }

  // ---------- messages from you ----------

  async function handleOwner(msg) {
    // Tapped a button under a draft
    if (msg.buttonId) {
      const [action, id] = msg.buttonId.split(":");
      const p = await store.getPending(id);
      if (!p) return whatsapp.sendText(owner, "That draft was already handled, replaced by a newer one, or expired.");
      if (action === "send") return sendReply(p, p.draft);
      if (action === "skip") return closePending(p);
      return;
    }

    const text = (msg.text || "").trim();
    // Swipe-replied to a draft
    if (msg.contextId) {
      const p = await store.pendingForOwnerMessage(msg.contextId);
      if (!p) return whatsapp.sendText(owner, "That draft was already handled, replaced by a newer one, or expired.");
      const redo = text.match(/^redo\s*:?\s*(.*)$/is);
      if (redo) return redraft(p, redo[1].trim());
      if (p.handover && /^(ok|okay|done|skip|👍)$/i.test(text)) return closePending(p);
      if (/^(ok|okay|send|yes|👍)$/i.test(text)) return sendReply(p, p.draft);
      if (/^skip$/i.test(text)) return closePending(p);
      if (text) return sendReply(p, text); // your own wording
      return;
    }

    // Anything else: show what's waiting (this also reopens WhatsApp's 24-hour window)
    const missed = await store.takeMissedAlerts();
    for (const a of missed) await whatsapp.sendText(owner, a);
    const waiting = await store.listPending();
    if (!waiting.length) {
      if (missed.length && !/^(help|\?)$/i.test(text)) return whatsapp.sendText(owner, "✅ No drafts waiting.");
      return whatsapp.sendText(owner, /^(help|\?)$/i.test(text) ? HELP : "✅ No drafts waiting.\n\n" + HELP);
    }
    await whatsapp.sendText(owner, `${waiting.length} draft(s) waiting:`);
    for (const p of waiting) await showDraft(p);
  }

  async function closePending(p) {
    await store.deletePending(p.id);
    return whatsapp.sendText(owner, p.handover ? `✔️ Done. The assistant will answer ${p.name} again.` : `⏭️ Skipped ${p.name}.`);
  }

  async function redraft(p, hint) {
    const history = await store.getHistory(p.to);
    const result = await agent.draftReply({ from: p.name, relation: p.relation, text: p.text, history, hint });
    if (result.error) return whatsapp.sendText(owner, `⚠️ ${result.error}`);
    const updated = { ...p, draft: result.draft, note: result.needs_me ? result.note_for_me : "", handover: false };
    await store.savePending(updated);
    await showDraft(updated);
  }

  async function sendReply(p, text) {
    try {
      await whatsapp.sendText(p.to, text);
    } catch (err) {
      if (err.windowClosed) {
        await store.deletePending(p.id);
        return whatsapp.sendText(owner, `⌛ More than 24 hours have passed since ${p.name}'s message, so WhatsApp won't let the business number reply. Message them yourself.`);
      }
      throw err;
    }
    await store.addHistory(p.to, { role: "me", text });
    await store.deletePending(p.id);
    await whatsapp.sendText(owner, `✅ Sent to ${p.name}.`);
  }

  // ---------- sending drafts to you ----------

  async function showDraft(p) {
    if (p.handover) {
      const body =
        `🙋 *${p.name}* needs you:\n${p.text}\n\n` +
        `🤖 *Assistant replied:*\n${p.draft}\n\n⚠️ ${p.note}\n\n` +
        "The assistant stays quiet in this chat until you answer.";
      const id = await sendToOwner(() => whatsapp.sendButtons(owner, body, [{ id: `skip:${p.id}`, title: "✔️ Done" }], "Swipe-reply to answer them"));
      if (id) await store.linkOwnerMessage(id, p.id);
      return;
    }
    const body =
      `💬 *${p.name}*${p.relation ? ` (${p.relation})` : ""}:\n${p.text}\n\n` +
      `✍️ *Draft:*\n${p.draft}` +
      (p.note ? `\n\n⚠️ ${p.note}` : "");
    const buttons = [
      { id: `send:${p.id}`, title: "✅ Send" },
      { id: `skip:${p.id}`, title: "⏭️ Skip" },
    ];
    const msgId = await sendToOwner(() => whatsapp.sendButtons(owner, body, buttons, "Swipe-reply to edit or redo"));
    if (msgId) await store.linkOwnerMessage(msgId, p.id);
  }

  const notifyOwner = (text) => sendToOwner(() => whatsapp.sendText(owner, text));

  /** Sends you an alert (e.g. a Calendly booking). If WhatsApp's 24h window is closed, keeps it for your next message. */
  async function alertOwner(text) {
    let windowClosed = false;
    await sendToOwner(async () => {
      try {
        return await whatsapp.sendText(owner, text);
      } catch (err) {
        windowClosed = Boolean(err.windowClosed);
        throw err;
      }
    });
    if (windowClosed) await store.saveMissedAlert(text);
    return !windowClosed;
  }

  /** WhatsApp only allows free messages to you within 24h of your last message to the business number. */
  async function sendToOwner(send) {
    try {
      return await send();
    } catch (err) {
      if (!err.windowClosed) throw err;
      if (ownerTemplate) {
        await whatsapp.sendTemplate(owner, ownerTemplate, ownerTemplateLang || "en");
        console.warn("[bot] 24h window closed: sent the wake-up template to you. Reply to it to see your drafts.");
      } else {
        console.warn("[bot] 24h window closed: send any message to the business number to receive your drafts.");
      }
      return null;
    }
  }

  return { handleWebhook, alertOwner };
}

/** Pulls incoming messages out of a WhatsApp webhook payload. Delivery/read statuses are ignored. */
export function extractMessages(body) {
  const out = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const names = {};
      for (const c of value.contacts ?? []) {
        if (c.wa_id) names[c.wa_id] = c.profile?.name;
        if (c.user_id) names[c.user_id] = c.profile?.name;
      }
      for (const m of value.messages ?? []) {
        // People with a WhatsApp username may come without a phone number, only a
        // business-scoped user ID (BSUID, e.g. "US.13491208655302741918"). Use it as their address then.
        const from = normalizePhone(m.from) || m.from_user_id || null;
        if (!from) continue;
        let text = null;
        if (m.type === "text") text = m.text?.body;
        else if (m.type === "button") text = m.button?.text;
        else if (m.image?.caption) text = m.image.caption;
        else if (m.document?.caption) text = m.document.caption;
        out.push({
          id: m.id,
          from,
          profileName: names[m.from] ?? names[m.from_user_id],
          type: m.type,
          text: text?.trim() || null,
          buttonId: m.interactive?.button_reply?.id ?? null,
          contextId: m.context?.id ?? null,
        });
      }
    }
  }
  return out;
}
