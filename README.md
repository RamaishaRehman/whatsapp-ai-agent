# WhatsApp Assistant (business number + Gemini + Vercel)

Your colleagues and boss message a **business WhatsApp number**. The assistant writes a reply in your voice with **Gemini** and sends the draft to **your personal WhatsApp** for approval. Nothing reaches them until you approve it.

```
Colleague ──> Business number ──> Vercel (this app) ──> Gemini writes a draft
                                        │
                     Your personal WhatsApp gets:
                     ┌────────────────────────────────────┐
                     │ 💬 Mr. Khan (My boss):              │
                     │ Send me the Q3 report               │
                     │ ✍️ Draft: Sure Sir, sending it now. │
                     │ ⚠️ Boss wants the Q3 report today   │
                     │   [ ✅ Send ]   [ ⏭️ Skip ]          │
                     └────────────────────────────────────┘
                                        │ you tap Send
Colleague <── Business number <─────────┘
```

**Your choices on each draft:**
- **✅ Send** sends the draft as it is
- **⏭️ Skip** sends nothing
- **Swipe-reply** to the draft with your own text sends your text instead
- **Swipe-reply** with `redo: say yes, 3pm works` gets a rewritten draft
- Send **list** to the business number to see every draft still waiting

If someone sends several messages before you approve, their drafts merge into one.

---

## Setup

### 1. Business number on Meta
1. Go to **developers.facebook.com → My Apps → Create app**, choose the **Business** type, and add **WhatsApp**.
2. **WhatsApp → API Setup**: add your business phone number and verify it with the SMS or call code.
   - The number **can't stay active in the normal WhatsApp or WhatsApp Business app** once it's on the API. If it's in an app now, delete that WhatsApp account in the app first (Settings → Account → Delete account).
3. Copy the **Phone number ID** into `WHATSAPP_PHONE_NUMBER_ID`.
4. Get a **permanent token**: Meta Business Settings → Users → **System users** → Add, assign your app and WhatsApp account, then **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`. Put it in `WHATSAPP_TOKEN`.
5. **App settings → Basic → App secret** goes in `WHATSAPP_APP_SECRET`.

### 2. Gemini key
Go to **aistudio.google.com/apikey → Create API key** and put it in `GEMINI_API_KEY`.

### 3. Deploy on Vercel
1. **vercel.com → Add New → Project**, then import this GitHub repo and deploy.
2. **Storage → Create → Upstash (Redis)** (free plan) and connect it to the project. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically. It's needed because Vercel forgets everything between messages.
3. **Settings → Environment Variables**: add `GEMINI_API_KEY`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WEBHOOK_VERIFY_TOKEN` (any secret word) and `OWNER_PHONE` (your personal number, e.g. `923001234567`).
4. Add **`PROFILE_JSON`**: paste your filled-in `profile.json` as the value. This keeps your contacts' names and numbers out of GitHub.
5. **Redeploy** so the variables take effect.

### 4. Connect the webhook
In Meta, go to **WhatsApp → Configuration → Webhook → Edit**:
- Callback URL: `https://<your-project>.vercel.app/api/webhook`
- Verify token: the same `WEBHOOK_VERIFY_TOKEN`
- **Verify and save**, then subscribe to **messages**

### 5. Start using it
1. From your **personal** WhatsApp, send `hi` to the business number. You should get "No drafts waiting".
2. Ask a colleague to message the business number. You'll get the draft with Send and Skip buttons.

---

## WhatsApp's 24-hour rule

WhatsApp lets the business number send normal messages to someone only **within 24 hours of their last message to it**.

- **To you:** send the business number any message once a day (e.g. `list`) so drafts can reach you. Or create a template so it can wake you up:
  WhatsApp Manager → **Message templates → Create** → category **Utility**, name `draft_waiting`, text *"You have new draft replies waiting. Reply to this message to see them."* Once it's approved, set `OWNER_TEMPLATE=draft_waiting`. Meta may charge a small fee for each template message.
- **To colleagues:** approve within 24 hours of their message. After that, the bot tells you to reply to them yourself.

## Sales assistant (auto-reply, 24/7)
Set **`AUTO_REPLY=true`** on Vercel and use a business profile: copy `profile.sales.example.json`, fill in your products, prices, delivery, payment, FAQs and rules, and paste it as **`PROFILE_JSON`**. Then redeploy.

- Customers get answers right away, using only the facts in your profile. Prices, stock and policies are never invented.
- When a customer finishes an order, it is confirmed to them and you get a 🛒 order summary on WhatsApp.
- Complaints, refunds, bulk orders and anything it isn't sure about are **handed over**: the customer gets a polite holding reply, you get an alert, and the assistant stays quiet in that chat until you swipe-reply with your answer or tap **Done**. A hand-over closes by itself after 48 hours.
- If asked, the assistant says it is the business's assistant. It never claims to be a human.

## Your profile
Edit `profile.json` (or `PROFILE_JSON` on Vercel): your name, role, writing style, rules, and **5–10 real replies you've sent** in `style_examples`, which is what makes drafts sound like you. Give contacts a `phone` (country code, no `+`) so the assistant knows who's who. Unknown numbers still get drafts.

## Calendly
Add **`CALENDLY_URL`** on Vercel (for example `https://calendly.com/your-name/30min`) and redeploy. When a colleague asks to meet or have a call and hasn't suggested a time, the draft offers your booking link. You still approve it like any other draft. For your boss, the draft says you'll check the calendar and flags the message for you instead. Leave `CALENDLY_URL` unset to turn this off.

### Calendly booking alerts
When someone books, cancels or reschedules on your Calendly, you get a WhatsApp message with the name, time, meeting link and their answers. This needs a **paid Calendly plan** (Standard or higher), because the free plan has no webhooks.

1. Make up a long random secret and add it on Vercel as **`CALENDLY_SIGNING_KEY`**. Optionally set **`OWNER_TIMEZONE`** (default `Asia/Karachi`). Then redeploy.
2. In Calendly, go to **Integrations → API & Webhooks → Personal access tokens → Generate new token**.
3. In your local `.env`, add `CALENDLY_TOKEN` (that token), the same `CALENDLY_SIGNING_KEY`, and `APP_URL=https://<your-project>.vercel.app`.
4. Run `npm run calendly:subscribe` once. It tells Calendly to send events to `/api/calendly`. Run it again if you change the signing key or the URL.

If WhatsApp's 24-hour window is closed when a booking comes in, the alert is kept for 7 days and shown the next time you message the business number.

## Test on your computer
```bash
npm install
copy .env.example .env      # fill it in
npm run dev                 # http://localhost:3000/api/webhook
npx ngrok http 3000         # use the https URL + /api/webhook in Meta
```
Set `DRY_RUN=true` to print WhatsApp messages instead of sending them. Without Redis settings, memory is kept in RAM.

`npm run paste` still runs the old copy-paste helper for your personal number (it opens WhatsApp Desktop with the reply typed in).

## Files
- `api/webhook.js`: the Vercel function
- `src/bot.js`: drafts, approvals, Send / Skip / redo
- `src/agent.js`: Gemini writes the reply in your voice
- `src/whatsapp.js`: WhatsApp Cloud API
- `src/store.js`: Upstash Redis (or memory) for chat history and waiting drafts
- `src/dev.js`: local test server
- `test/`: run with `npm test`

## Privacy
Messages are processed by Google's Gemini API and stored in your Upstash Redis database (chat history, last 20 per person, plus waiting drafts that expire after 2 days). Check that your company allows this.
