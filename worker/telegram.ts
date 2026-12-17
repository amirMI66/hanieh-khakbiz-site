import type { Env } from './env';
import { json, nowIso, clean } from './util';

// ─────────────────────────────────────────────────────────────
//  Hanieh's side of live chat runs in Telegram.
//  • New chats and visitor messages arrive from the site's bot.
//  • She answers by tapping "Reply" on a visitor's message.
//  • Commands: /online, /away, /auto, /status, /end (as a reply), /help
// ─────────────────────────────────────────────────────────────

const tgBase = (env: Env) => `${env.TELEGRAM_API_BASE || 'https://api.telegram.org'}/bot${env.TELEGRAM_BOT_TOKEN}`;
export const telegramReady = (env: Env) => !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);

/** Secret Telegram sends with every webhook call. Uses TELEGRAM_WEBHOOK_SECRET if set,
 *  otherwise one derived from the bot token, so only one secret has to be entered. */
async function webhookSecret(env: Env) {
  if (env.TELEGRAM_WEBHOOK_SECRET) return env.TELEGRAM_WEBHOOK_SECRET;
  if (!env.TELEGRAM_BOT_TOKEN) return '';
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`hk-webhook:${env.TELEGRAM_BOT_TOKEN}`));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Send a message to Hanieh (or another chat). Returns Telegram's message id, or null. */
export async function tgSend(env: Env, text: string, opts: { chatId?: string; replyTo?: number } = {}) {
  if (!env.TELEGRAM_BOT_TOKEN) return null;
  const chat_id = opts.chatId ?? env.TELEGRAM_CHAT_ID;
  if (!chat_id) return null;
  try {
    const r = await fetch(`${tgBase(env)}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id, text: text.slice(0, 4000), disable_web_page_preview: true,
        ...(opts.replyTo ? { reply_parameters: { message_id: opts.replyTo, allow_sending_without_reply: true } } : {}),
      }),
    });
    const out = await r.json<{ ok: boolean; result?: { message_id: number } }>();
    return out.ok ? out.result!.message_id : null;
  } catch (e) {
    console.error('telegram send failed', e);
    return null;
  }
}

/** Short alert to Hanieh's Telegram (no-op if Telegram isn't set up). */
export async function notifyHanieh(env: Env, text: string) {
  if (telegramReady(env)) await tgSend(env, text);
}

// ───────────────────────── Availability ─────────────────────────

/** 'online' | 'away' | 'auto' (auto = office hours: Mon–Fri 9–19, Sat 9–13, Vancouver time) */
export async function getLiveMode(env: Env) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'live_mode'").first<{ value: string }>();
  return (r?.value as 'online' | 'away' | 'auto') ?? 'auto';
}

function inOfficeHours(env: Env, d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: env.TIMEZONE, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(d);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const mins = Number(parts.find((p) => p.type === 'hour')?.value) * 60 + Number(parts.find((p) => p.type === 'minute')?.value);
  if (['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(wd)) return mins >= 9 * 60 && mins < 19 * 60;
  if (wd === 'Sat') return mins >= 9 * 60 && mins < 13 * 60;
  return false;
}

export async function isOnline(env: Env) {
  if (!telegramReady(env)) return false;
  const mode = await getLiveMode(env);
  return mode === 'online' || (mode === 'auto' && inOfficeHours(env));
}

// ───────────────────────── Webhook ─────────────────────────

interface TgMessage {
  message_id: number;
  chat: { id: number };
  from?: { first_name?: string };
  text?: string;
  reply_to_message?: { message_id: number };
}

const HELP = `Commands:
/online – show you as available on the website
/away – show you as away (visitors leave their details instead)
/auto – available during office hours only (default)
/status – list open chats
/end – reply to a visitor's message with /end to close that chat

To answer a visitor, tap "Reply" on their message and type.`;

/** POST /api/telegram — Telegram sends every message Hanieh writes to the bot here. */
export async function handleTelegramWebhook(req: Request, env: Env) {
  // Only Telegram knows this secret (it's set when the webhook is connected).
  const secret = await webhookSecret(env);
  if (!secret || req.headers.get('x-telegram-bot-api-secret-token') !== secret) {
    return new Response('forbidden', { status: 403 });
  }
  let update: { message?: TgMessage };
  try { update = await req.json(); } catch { return json({ ok: true }); }
  const m = update.message;
  if (!m || !m.text) return json({ ok: true });
  const chatId = String(m.chat.id);
  const text = m.text.trim();

  // Setup helper: tell whoever writes /start their chat id. Nothing else is shared with other chats.
  if (chatId !== String(env.TELEGRAM_CHAT_ID ?? '')) {
    if (text.startsWith('/start')) {
      await tgSend(env, `Hi! Your Telegram chat ID is ${chatId}.\nAdd it to the website settings as TELEGRAM_CHAT_ID to receive live chats here.`, { chatId });
    }
    return json({ ok: true });
  }

  const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@.*$/, '');
  if (cmd === '/start' || cmd === '/help') { await tgSend(env, `You're connected. 👋\n\n${HELP}`); return json({ ok: true }); }
  if (cmd === '/online' || cmd === '/away' || cmd === '/auto') {
    const mode = cmd.slice(1);
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('live_mode', ?)").bind(mode).run();
    const label = mode === 'online' ? '🟢 You show as available on the website.' : mode === 'away' ? '⚪ You show as away. Visitors will leave their details.' : '🕘 Automatic: available during office hours.';
    await tgSend(env, label);
    return json({ ok: true });
  }
  if (cmd === '/status') {
    const open = await env.DB.prepare(`SELECT id, name, email, last_visitor_at FROM live_sessions WHERE status = 'open' AND created_at >= ? ORDER BY id DESC LIMIT 10`)
      .bind(new Date(Date.now() - 24 * 3600_000).toISOString()).all<{ id: number; name: string; email: string }>();
    const mode = await getLiveMode(env);
    await tgSend(env, `Mode: ${mode}${(await isOnline(env)) ? ' (available now)' : ' (away now)'}\nOpen chats today: ${open.results.length}\n` +
      open.results.map((s) => `• #${s.id} ${s.name} <${s.email}>`).join('\n'));
    return json({ ok: true });
  }

  // Everything else must be a reply to one of the visitor's messages.
  const replyTo = m.reply_to_message?.message_id;
  const target = replyTo
    ? await env.DB.prepare('SELECT s.id, s.status, s.lead_id FROM live_messages lm JOIN live_sessions s ON s.id = lm.session_id WHERE lm.tg_message_id = ? LIMIT 1')
        .bind(replyTo).first<{ id: number; status: string; lead_id: number | null }>()
    : null;
  if (!target) {
    await tgSend(env, 'Please tap "Reply" on the visitor\'s message so I know which chat this is for. Send /help for commands.');
    return json({ ok: true });
  }
  if (cmd === '/end') {
    await env.DB.prepare("UPDATE live_sessions SET status = 'closed' WHERE id = ?").bind(target.id).run();
    await env.DB.prepare("INSERT INTO live_messages (session_id, sender, text) VALUES (?, 'system', ?)")
      .bind(target.id, 'Hanieh has ended the chat. Thanks for reaching out!').run();
    await tgSend(env, `Chat #${target.id} closed.`);
    return json({ ok: true });
  }
  if (target.status !== 'open') {
    await tgSend(env, `Chat #${target.id} is closed, so the visitor won't see this. Reply by email instead.`);
    return json({ ok: true });
  }
  await env.DB.batch([
    env.DB.prepare("INSERT INTO live_messages (session_id, sender, text, tg_message_id) VALUES (?, 'hanieh', ?, ?)").bind(target.id, clean(text, 2000), m.message_id),
    env.DB.prepare('UPDATE live_sessions SET last_hanieh_at = ? WHERE id = ?').bind(nowIso(), target.id),
    // She's talking to them, so the automatic follow-up emails can stop.
    env.DB.prepare(`UPDATE leads SET status = CASE WHEN status = 'new' THEN 'contacted' ELSE status END,
        contacted_at = COALESCE(contacted_at, ?), next_followup_at = NULL, updated_at = ? WHERE id = ?`).bind(nowIso(), nowIso(), target.lead_id),
  ]);
  return json({ ok: true });
}

/** Admin: connect the bot to this website (sets Telegram's webhook). */
export async function connectTelegram(env: Env) {
  if (!env.TELEGRAM_BOT_TOKEN) return 'Add the TELEGRAM_BOT_TOKEN secret first (see README).';
  const secret = await webhookSecret(env);
  const r = await fetch(`${tgBase(env)}/setWebhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${env.SITE_URL}/api/telegram`, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: true }),
  });
  const out = await r.json<{ ok: boolean; description?: string }>();
  return out.ok ? 'Telegram connected. Hanieh can now send /start to the bot.' : `Telegram said: ${out.description ?? 'error'}`;
}
