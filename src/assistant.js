// Paste a WhatsApp message, get a reply in your voice, approve it, paste it back into WhatsApp.
import "dotenv/config";
import readline from "node:readline/promises";
import { loadProfile, findContact } from "./profile.js";
import { createAgent } from "./agent.js";
import { createHistory } from "./history.js";
import { copyToClipboard } from "./clipboard.js";
import { normalizePhone, openDraft } from "./whatsappLink.js";

/** Phone for a name from profile.json contacts, or the "From" text itself if it is a number. */
function phoneFor(from) {
  const contact = profile.contacts?.find((c) => c.name.toLowerCase() === from.toLowerCase());
  return normalizePhone(contact?.phone) || normalizePhone(from);
}

const profile = loadProfile();
const agent = createAgent(profile);
const history = createHistory();
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

async function readMessage() {
  console.log("Paste their message (press Enter on an empty line to finish):");
  const lines = [];
  while (true) {
    const line = await rl.question(lines.length ? "  " : "> ");
    if (!line.trim()) {
      if (lines.length) break;
      continue;
    }
    lines.push(line);
  }
  return lines.join("\n").trim();
}

console.log(`\nWhatsApp reply assistant for ${profile.me.name}`);
console.log(`Commands at "From": /quit, /forget <name>\n`);

let lastFrom = "";
while (true) {
  const fromInput = (await rl.question(`From${lastFrom ? ` [${lastFrom}]` : ""}: `)).trim();
  if (fromInput === "/quit") break;
  if (fromInput.startsWith("/forget ")) {
    history.clear(fromInput.slice(8));
    console.log("  Chat memory cleared.\n");
    continue;
  }
  const from = fromInput || lastFrom;
  if (!from) continue;
  lastFrom = from;

  const text = await readMessage();
  let hint;
  while (true) {
    process.stdout.write("  Drafting...\r");
    const relation = findContact(profile, { name: from, phone: from })?.relation;
    const r = await agent.draftReply({ from, relation, text, history: history.get(from), hint });
    if (r.error) {
      console.log(`  ! ${r.error}`);
      break;
    }
    if (r.needs_me) console.log(`\n  ⚠  NEEDS YOU: ${r.note_for_me || "check this one yourself"}`);
    console.log(`\n  Draft:  ${r.draft}\n`);

    const phone = phoneFor(from);
    const enterDoes = phone ? "put in WhatsApp" : "copy";
    const choice = (await rl.question(`  [Enter] ${enterDoes}  ·  e edit  ·  r redo with instructions  ·  s skip: `)).trim().toLowerCase();
    let finalText = null;
    if (choice === "") finalText = r.draft;
    else if (choice === "e") finalText = (await rl.question("  Your reply: ")).trim() || null;
    else if (choice === "r") {
      hint = (await rl.question("  What should it say? (e.g. 'say yes, by 5pm'): ")).trim();
      continue;
    }

    history.add(from, { role: "them", name: from, text });
    if (finalText) {
      history.add(from, { role: "me", text: finalText });
      copyToClipboard(finalText); // also on the clipboard, just in case
      if (phone && openDraft(phone, finalText)) {
        console.log(`  ✓ Draft is in your WhatsApp chat with ${from}. Check it and press Send.\n`);
      } else {
        if (!phone) console.log(`  (No phone number for "${from}" in profile.json, so it can't open the chat.)`);
        console.log(`  ✓ Copied. Paste it in WhatsApp: ${finalText}\n`);
      }
    } else {
      console.log("  Skipped.\n");
    }
    break;
  }
}
rl.close();
