# WhatsApp Reply Assistant

Drafts replies to your 1-to-1 work chats **in your own voice**. You check every draft before it goes out; nothing is ever sent by itself.

For each message it:
- writes a short reply the way you would (your tone, language, "Sir"/"Ma'am", and so on)
- remembers the recent chat with that person, so replies fit the conversation
- **flags messages that need you** (boss instructions, approvals, deadlines, money, anything it would have to guess) and writes a safe holding reply such as "Let me check and get back to you"

## How it works

Paste the message you received. The assistant writes the reply and **puts it in the message box of that person's WhatsApp chat**. You read it and press **Send** yourself:

```
From: Ahmed
Paste their message:
> Is sir free today for 10 min?
>
  ⚠  NEEDS YOU: Ahmed wants 10 minutes with the boss today
  Draft:  Let me check his schedule and get back to you shortly 👍

  [Enter] put in WhatsApp  ·  e edit  ·  r redo with instructions  ·  s skip:
  ✓ Draft is in your WhatsApp chat with Ahmed. Check it and press Send.
```

- **Enter** opens WhatsApp Desktop on that chat with the reply already typed. It uses WhatsApp's official click-to-chat link, so nothing is sent automatically and there's no ban risk. The person needs a `phone` in `profile.json`, or you can type their number at "From". Without a number, the reply is copied to your clipboard for you to paste.
- Set `WHATSAPP_OPEN=web` in `.env` to open WhatsApp Web in the browser instead of the Desktop app.
- **r** lets you steer it, e.g. "say yes, 3pm works", and it rewrites the reply in your style.
- **e** lets you type your own reply, which is still saved to the chat memory.

## Setup

Needs Node.js 20 or newer.

```bash
npm install
copy .env.example .env        # macOS/Linux: cp .env.example .env
```

1. Put your Claude API key in `.env` (`ANTHROPIC_API_KEY`). Get one at platform.claude.com → API keys.
2. Edit **`profile.json`**:
   - `me`: your name, role, who you support, what you handle, and **how you write**
   - `contacts`: the people you chat with most, **spelled exactly as you'll type them at "From"**, with their `phone` (country code + number, e.g. `923001234567`) and how to treat each one
   - `rules.never`: things a draft must never do (agree to deadlines, share the boss's schedule, and so on)
   - `rules.flag_for_me`: things it should hand back to you
   - `style_examples`: **paste 5–10 real replies you've sent.** This makes the biggest difference to how much the drafts sound like you.
3. Run it:
   ```bash
   npm start
   ```

At the "From" prompt, press Enter to reuse the last name, type `/forget Name` to clear that chat's memory, or `/quit` to exit.

## Connecting WhatsApp's in-app Agents key (later)

WhatsApp is testing **Settings → Agents**, which gives you an API key for an outside agent. Meta hasn't published developer documentation for it yet, so it can't be connected today. Early reports describe the agent appearing as **its own chat** in WhatsApp. That may mean it can't read or reply inside your chats with colleagues at all, only talk to you in its own chat.

When Meta publishes the docs, the drafting logic here (`src/agent.js`, `draftReply`) stays the same. Only a small connector needs adding, which would:
1. receive new 1-to-1 messages (groups ignored)
2. call `draftReply({ from, text, history })`
3. send the draft to **you** for approval, and only then send it to the colleague

## Privacy

Every message you paste is sent to Anthropic's API to write the draft. Check that your company allows work chats to be processed by an outside AI service, and leave out passwords, salaries and confidential documents. Chat memory is stored only on this computer, in `data/history.json`.

## Files

- `profile.json`: who you are, your contacts, rules and style examples
- `src/agent.js`: writes the draft and decides whether a message needs you (one Claude call)
- `src/assistant.js`: the terminal app
- `src/history.js`: per-person chat memory (last 20 messages)
- `src/whatsappLink.js`: opens the chat with the reply prefilled
- `src/clipboard.js`: copies the approved reply
- `test/`: run with `npm test`

Optional: set `CLAUDE_MODEL=claude-haiku-5-5` in `.env` for much cheaper drafts (default `claude-opus-5-5`).
