# Hanieh Khakbiz: website, leads and chatbot

One Cloudflare project that runs:

- **The website**: fast static pages built with Astro (`src/`)
- **Contact form**: saves every message to a database and emails Hanieh
- **Automatic emails** (sent free through Resend, from contact@ her domain):
  - an instant thank-you email to the lead
  - a day-2 follow-up and a day-7 follow-up, which stop as soon as they book or you mark them "contacted"
  - meeting reminders 24 hours and about 2 hours before each call
  - an unsubscribe link in every follow-up (required by Canada's anti-spam law, CASL)
- **Calendly**: the free plan works. Bookings are saved to the database and Hanieh gets an alert.
- **Chatbot**: free Cloudflare AI, limited to approved information about Hanieh's services, with quick-reply buttons and an in-chat "Get a free quote" form
- **Live chat**: visitors can chat with Hanieh; she answers from Telegram on her phone. When she's away, the chat collects their details instead
- **Leads dashboard** at `/admin`, private and behind a login

Monthly cost: **$0**, plus the domain (about $10–15 a year).

---

## What you need before you start

| Account | Cost | Used for |
|---|---|---|
| Cloudflare (you have it) | Free | Hosting, database, AI, spam check, login for /admin, email forwarding |
| GitHub | Free | Stores the code and publishes changes automatically |
| Resend (resend.com) | Free (100 emails a day) | Sends the automatic emails |
| Calendly (hers) | Free | Bookings |
| Node.js 22 or newer on your computer | Free | Runs the commands below |

---

## Step-by-step setup (do these once)

### 1. Domain
Cloudflare dashboard → **Domain Registration → Register Domains** → buy the domain, e.g. `haniehkhakbiz.ca`.
List Hanieh as the **registrant** (legal owner) and turn on auto-renew. She must click the confirmation email from the .ca registry.

Then replace `haniehkhakbiz.ca` everywhere in the project with the real domain. Search all files for `haniehkhakbiz.ca` and for `TODO`.

### 2. Put the code on GitHub
1. Create a new **private** repository on GitHub, e.g. `hanieh-site`.
2. Unzip this project, open a terminal in the folder and run:
   ```bash
   git init && git add . && git commit -m "First version"
   git branch -M main
   git remote add origin https://github.com/YOUR-NAME/hanieh-site.git
   git push -u origin main
   ```

### 3. Install and log in to Cloudflare
```bash
npm install
npx wrangler login
```

### 4. Create the leads database
> **Already done (Dec 16):** `hanieh-leads` exists in your Cloudflare account with all tables, and its id is in `wrangler.jsonc`. Skip this step.

```bash
npx wrangler d1 create hanieh-leads
```
Copy the `database_id` it prints into `wrangler.jsonc` (replace the zeros). Then create the tables:
```bash
npm run db:setup
```

### 5. contact@ email address
**Receiving** (free): Cloudflare dashboard → your domain → **Email → Email Routing** → turn it on.
1. **Destination addresses** → add **both** of Hanieh's inboxes, `Hkhakbiz332uyc@wfgmail.ca` and `Hanieh.khakbiz6@gmail.com`. Each one gets a verification email that she must click.
2. **Routing rules** → create `contact@yourdomain.ca` → action **Send to a Worker** → `hanieh-khakbiz` (do this after the first deploy in step 10).
   The Worker checks whether the sender is a lead (if so, their follow-ups stop) and then delivers the email to her inbox.
3. Both addresses are already set in `wrangler.jsonc` (`FORWARD_TO` and `NOTIFY_EMAIL`, separated by a comma). Every alert and every email to contact@ goes to both.

**Sending** (free): sign up at resend.com → **Domains → Add domain** → enter the domain. Resend shows a few DNS records; add them in Cloudflare (DNS → Records), or let Resend add them automatically with its Cloudflare button. Wait until Resend shows **Verified**. Then **API Keys → Create** and copy the key.
```bash
npx wrangler secret put RESEND_API_KEY
```
(paste the key when asked)

> Tip: so Hanieh can also *reply* from contact@ in Gmail, add it under Gmail → Settings → Accounts → "Send mail as", using Resend's SMTP details (smtp.resend.com, port 465, username `resend`, password = an API key).

### 6. Calendly
Her booking link (`https://calendly.com/hanieh-khakbiz/30min`) is already set in `src/site.config.ts` and `wrangler.jsonc`.
1. Hanieh's Calendly → **Integrations → API and Webhooks → Personal access tokens → Generate new token**.
2. Save it:
   ```bash
   npx wrangler secret put CALENDLY_TOKEN
   ```
4. In Calendly, turn off Calendly's own reminder emails if you want to avoid doubles. The site sends reminders itself.

### 7. Spam protection for the form (Turnstile)
Cloudflare dashboard → **Turnstile → Add widget** → hostname = your domain → mode **Managed**.
- Put the **site key** in `src/site.config.ts` (`turnstileSiteKey`).
- Save the **secret key**:
  ```bash
  npx wrangler secret put TURNSTILE_SECRET
  ```
Also add two random secrets (type any long random text for each). One anonymises chatbot rate limits; the other signs the "Mark as contacted" buttons:
```bash
npx wrangler secret put HASH_SALT
npx wrangler secret put LINK_SECRET
```

### 8. Business details
Edit `src/site.config.ts`: phone, licence number, the WFG disclaimer (word for word), Calendly link.
In `wrangler.jsonc`: `SITE_URL`, `FROM_EMAIL`, `REPLY_TO`, `NOTIFY_EMAIL` (where lead alerts go), `CALENDLY_URL`.

### 9. Connect the domain
In `wrangler.jsonc`, remove the `//` in front of the `"routes"` lines (and check the domain).

### 10. First deploy
```bash
npm run deploy
```
Open the domain. The site should load.

### 11. Lock the leads dashboard (/admin)
Cloudflare dashboard → **Zero Trust** (free for up to 50 users; pick a team name) → **Access → Applications → Add an application → Self-hosted**:
- Application domain: `yourdomain.ca`, path `admin`
- Policy: **Allow** → Include → **Emails** → Hanieh's email and yours
- Login method: **One-time PIN**, so a code is emailed to them

After saving, open the application → **Overview** and copy the **Application Audience (AUD) Tag**. Your team domain is shown under Settings → Custom Pages (looks like `https://yourteam.cloudflareaccess.com`).
Put both in `wrangler.jsonc` (`ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`) and run `npm run deploy` again.

The dashboard stays locked until these two values are set.

### 12. Live chat on Hanieh's phone (Telegram)
Visitors chat in the website's chat window; Hanieh receives and answers in Telegram.
1. In Telegram, open **@BotFather** → `/newbot` → name it e.g. "Hanieh Khakbiz Website" → copy the **token** it gives you.
2. Save it as a secret named `TELEGRAM_BOT_TOKEN` (Worker → Settings → Variables and Secrets, or `npx wrangler secret put TELEGRAM_BOT_TOKEN`).
   The webhook secret is derived from the token automatically; set `TELEGRAM_WEBHOOK_SECRET` only if you want your own.
3. Deploy (`npm run deploy`), open `/admin` → **Connect Telegram bot**.
4. Hanieh opens the new bot in Telegram and sends `/start`. The bot replies with her **chat ID**. Save it:
   ```bash
   npx wrangler secret put TELEGRAM_CHAT_ID
   ```
5. Hanieh sends `/start` again: the bot says "You're connected".

**How Hanieh uses it**
- A new chat arrives as "🟢 Live chat #12 from the website" with the visitor's name, email and question.
- To answer, she taps **Reply** on any of that visitor's messages and types. The answer appears in the visitor's chat window within a few seconds.
- `/online` (show available), `/away` (visitors leave details instead), `/auto` (available during office hours only, the default), `/status` (open chats), and `/end` as a reply closes a chat.
- When she replies, the lead is marked **contacted** automatically. Every chat also creates a lead in the dashboard, with the conversation attached.
- When she's away, visitors fill in a short form instead; it arrives as a lead (email + Telegram alert) and the follow-up emails start.

### 13. Automatic publishing from GitHub (optional but handy)
Cloudflare dashboard → **Workers & Pages → hanieh-khakbiz → Settings → Build → Connect** your GitHub repo.
Build command: `npm run build`. Deploy command: `npx wrangler deploy`.
From then on, every change pushed to GitHub goes live in about a minute.

---

## Test checklist after launch
- [ ] Send the contact form with your own email. You get the thank-you email, and Hanieh gets the alert.
- [ ] The lead appears in `/admin`, behind the login.
- [ ] Book a test call in the embedded calendar. Within a minute the lead shows **booked** and Hanieh gets a booking alert.
- [ ] The next morning, check the 24-hour reminder arrived, then cancel the test booking in Calendly.
- [ ] Ask the chatbot a few questions, including "what should I buy?" (it should refuse and suggest a call).
- [ ] Click **Unsubscribe** in a follow-up email.
- [ ] Click **Mark as contacted** in a new-lead alert. The lead shows "contacted" in /admin.
- [ ] Reply to the thank-you email from the test address. The lead shows "replied by email" in /admin.
- [ ] Dashboard → **Email me the waiting list now** delivers the morning list.
- [ ] Chat → **Get a free quote**: the lead appears in /admin (source "chat") and Hanieh gets an email + Telegram alert.
- [ ] Chat → **Talk to Hanieh** during office hours: Hanieh replies from Telegram and the reply shows in the website chat.
- [ ] Hanieh sends `/away`, then try **Talk to Hanieh** again: you should get the "leave your details" form.
- [ ] Check `https://yourdomain.ca/sitemap-index.xml` loads, then submit it in Google Search Console.

---

## Day-to-day

**Change text on the website:** edit files in `src/pages/` (home page = `src/pages/index.astro`), then `npm run deploy`, or push to GitHub if step 12 is set up.

**Change the automatic emails:** `worker/email.ts`. (The site is English-only; the Farsi versions there are unused.)

**Add Google reviews:** paste each approved review into `src/data/reviews.ts` (word for word) and update the rating and count there, then deploy. Set her Google **Place ID** in `src/site.config.ts` to turn on the "Write a review" and "See all reviews" buttons. The section stays hidden until there's a Place ID or at least one review.

**Change what the chatbot knows:** the `KNOWLEDGE` section in `worker/chat.ts`. It can only answer from that text.

**Preview on your computer:**
```bash
cp .dev.vars.example .dev.vars
npm run db:setup:local
npm run preview      # opens http://localhost:8787
```
On your computer, emails are printed in the terminal instead of being sent, and `/admin` needs no login. The chatbot only works on the live site.

**See what happened:** Cloudflare dashboard → Workers & Pages → hanieh-khakbiz → **Logs**.

**Export leads:** `/admin` → Export CSV.

---

## How the automation works

```
Contact form ─► database ─► thank-you email to lead + alert to Hanieh
                    │
       every hour ──┼─► day 2: follow-up    (only if still "new" and not unsubscribed)
                    ├─► day 7: last follow-up
                    ├─► check Calendly for new bookings / cancellations ─► alert Hanieh, mark lead "booked"
                    ├─► reminders 24 h and ~2 h before each call
                    └─► 8 am: list of leads still waiting ─► Hanieh

Email to contact@ ─► is it from a lead? stop their follow-ups ─► deliver to Hanieh's inbox
```

### How we know a lead has been contacted
Follow-ups go out only while a lead's status is **new**. They stop when:
- **Hanieh clicks "Mark as contacted"**: the button is in every new-lead alert and in the morning email. No login needed; it asks "Mark X as contacted?" and she confirms.
- **The lead replies** to any email (detected on emails to contact@).
- **The lead books a call** in Calendly.
- **The lead unsubscribes**, or Hanieh changes their status in the dashboard.

**Morning list:** every day at 8 am Vancouver time, if anyone has been waiting more than 12 hours, Hanieh gets one email listing them, with a **Mark contacted** button next to each. Leads who replied by email stay on the list (marked "replied by email") until she marks them, because they're still waiting for her. She can also send the list any time from the dashboard.

Phone calls and emails from her personal Gmail can't be detected automatically; that's what the button is for.

## Limits on the free plans
- Resend: 100 emails a day, 3,000 a month.
- Cloudflare AI: about 10,000 "neurons" a day, roughly 100+ chatbot answers. The bot caps itself at 25 questions per visitor and 400 a day in total (set in `wrangler.jsonc`).
- D1 database: 5 GB, far more than needed.

## Before going live: compliance
- [ ] WFG approves all wording, the job titles shown, the chatbot's knowledge text, and the email templates.
- [ ] The WFG disclaimer and licence number are filled in, word for word.
- [ ] The privacy policy (`src/pages/privacy.astro`) is reviewed and dated.

## Structured data (schema.org)

Every page carries JSON-LD for Google, built in `src/layouts/Base.astro`:
- **InsuranceAgency** (the business: address, map, hours, areas served BC and Ontario, services, WFG as parent organization)
- **Person** (Hanieh, linked to the business)
- **WebSite**

Plus, per page: home **WebPage** + **FAQPage**; About **AboutPage** + **BreadcrumbList**; Contact **ContactPage** + **BreadcrumbList** + **FAQPage**.
Add her phone number (`phoneHref`) and profile links (`sameAs`, e.g. Google Business Profile, LinkedIn) in `src/site.config.ts` and they flow into the schema.
Check after launch with Google's Rich Results Test and the Schema Markup Validator.

## Preview copy

`python3 scripts/make-preview.py` (after `npm run build`) writes a copy with relative links to `../preview`, for viewing without a server.
