export interface Env {
  DB: D1Database;
  AI: Ai;
  ASSETS: Fetcher;

  // ── Settings (wrangler.jsonc "vars") ──
  SITE_URL: string;          // https://haniehkhakbiz.ca
  FROM_EMAIL: string;        // "Hanieh Khakbiz <contact@haniehkhakbiz.ca>"
  REPLY_TO: string;          // contact@haniehkhakbiz.ca
  NOTIFY_EMAIL: string;      // where Hanieh gets alerts (comma-separated for several)
  FORWARD_TO: string;        // her real inboxes (comma-separated): emails to contact@ are delivered here
  CALENDLY_URL: string;      // her booking page
  TIMEZONE: string;          // America/Vancouver
  BUSINESS_ADDRESS: string;  // shown in email footers (required by CASL)
  CHAT_MODEL: string;        // Workers AI model id
  CHAT_DAILY_LIMIT_PER_VISITOR: string;
  CHAT_DAILY_LIMIT_TOTAL: string;
  ACCESS_TEAM_DOMAIN: string; // e.g. https://yourteam.cloudflareaccess.com
  ACCESS_AUD: string;         // Access application "AUD" tag
  DEV_MODE?: string;          // "true" only on your computer (.dev.vars)
  CALENDLY_API_BASE?: string; // testing only

  // ── Secrets (set with `npx wrangler secret put NAME`) ──
  RESEND_API_KEY?: string;
  CALENDLY_TOKEN?: string;
  TURNSTILE_SECRET?: string;
  HASH_SALT?: string;
  LINK_SECRET?: string;      // signs the "Mark as contacted" links
  TELEGRAM_BOT_TOKEN?: string;      // from @BotFather
  TELEGRAM_WEBHOOK_SECRET?: string; // any long random text
  TELEGRAM_CHAT_ID?: string;        // Hanieh's chat with the bot (the bot tells her on /start)
  TELEGRAM_API_BASE?: string;       // testing only
}

export const isDev = (env: Env) => env.DEV_MODE === 'true';
