import type { Env } from './env';
import { isDev } from './env';
import { json, clean, isEmail, randomToken, nowIso, addDays } from './util';
import { sendMail, thankYou, followUp, alertNewEnquiry } from './email';
import { contactedUrl } from './tracking';
import { notifyHanieh } from './telegram';

export interface Lead {
  id: number; email: string; name: string | null; phone: string | null; lang: string; topic: string | null;
  source: string; status: string; consent_at: string | null; unsubscribed_at: string | null; unsub_token: string;
  followup_step: number; next_followup_at: string | null; notes: string | null; created_at: string; updated_at: string;
}

export const unsubUrl = (env: Env, lead: Pick<Lead, 'unsub_token'>) => `${env.SITE_URL}/u/${lead.unsub_token}`;

/** Find a lead by email, or create one. Updates name/phone/lang if newly provided. */
export async function upsertLead(env: Env, d: { email: string; name?: string; phone?: string; lang?: string; topic?: string; source: string; consent?: boolean }) {
  const existing = await env.DB.prepare('SELECT * FROM leads WHERE email = ?').bind(d.email).first<Lead>();
  if (existing) {
    await env.DB.prepare(`UPDATE leads SET name = COALESCE(NULLIF(?, ''), name), phone = COALESCE(NULLIF(?, ''), phone),
        lang = COALESCE(NULLIF(?, ''), lang), topic = COALESCE(NULLIF(?, ''), topic),
        consent_at = CASE WHEN ? THEN ? ELSE consent_at END, updated_at = ? WHERE id = ?`)
      .bind(d.name ?? '', d.phone ?? '', d.lang ?? '', d.topic ?? '', d.consent ? 1 : 0, nowIso(), nowIso(), existing.id).run();
    const lead = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(existing.id).first<Lead>();
    return { lead: lead!, isNew: false };
  }
  const lead = await env.DB.prepare(`INSERT INTO leads (email, name, phone, lang, topic, source, consent_at, unsub_token)
      VALUES (?,?,?,?,?,?,?,?) RETURNING *`)
    .bind(d.email, d.name || null, d.phone || null, d.lang || 'en', d.topic || null, d.source, d.consent ? nowIso() : null, randomToken())
    .first<Lead>();
  return { lead: lead!, isNew: true };
}

async function verifyTurnstile(env: Env, token: string, ip: string | null) {
  if (isDev(env)) return true;
  if (!env.TURNSTILE_SECRET) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const out = await r.json<{ success: boolean }>();
  return out.success === true;
}

export interface EnquiryFields {
  name: string; email: string; phone: string; message: string; topic: string; lang: 'en' | 'fa'; consent: boolean;
}

/** Validate the fields shared by the contact form and the chat forms. Returns an error message or the fields. */
export async function parseEnquiry(req: Request, env: Env, body: Record<string, unknown>): Promise<{ error: string; silent?: boolean } | EnquiryFields> {
  // Honeypot: bots fill the hidden "hp_x7" field. (It used to be called "company", but Chrome
  // autofilled that for real visitors, so their messages were silently dropped.)
  if (clean(body.hp_x7, 100)) return { error: 'spam', silent: true };
  const f: EnquiryFields = {
    name: clean(body.name, 120),
    email: clean(body.email, 200).toLowerCase(),
    phone: clean(body.phone, 40),
    message: clean(body.message, 3000),
    topic: ['life', 'living', 'retirement', 'resp', 'disability', 'other'].includes(String(body.topic)) ? String(body.topic) : 'other',
    lang: body.lang === 'fa' ? 'fa' : 'en',
    consent: body.consent === 'on' || body.consent === true,
  };
  if (!f.name || !isEmail(f.email)) return { error: 'Please add your name and a valid email.' };
  if (!f.consent) return { error: 'Please tick the consent box so Hanieh can reply.' };
  const token = clean(body['cf-turnstile-response'], 2048);
  if (!(await verifyTurnstile(env, token, req.headers.get('cf-connecting-ip')))) {
    return { error: 'The spam check failed. Please refresh the page and try again.' };
  }
  return f;
}

/** Save an enquiry as a lead, start follow-ups, and alert Hanieh (email + Telegram). */
/** alertTitle: heading for the Telegram alert; pass null to skip the Telegram alert. */
export async function saveEnquiry(env: Env, ctx: ExecutionContext, f: EnquiryFields, source: string, page: string, alertTitle?: string | null) {
  const { lead, isNew } = await upsertLead(env, { email: f.email, name: f.name, phone: f.phone, lang: f.lang, topic: f.topic, source, consent: f.consent });
  await env.DB.prepare('INSERT INTO enquiries (lead_id, topic, message, page) VALUES (?,?,?,?)')
    .bind(lead.id, f.topic, f.message, page.slice(0, 300)).run();

  // Start the follow-up sequence for new leads, or restart it for a lead who went quiet.
  const startSequence = !lead.unsubscribed_at && (lead.status === 'new' || lead.status === 'closed') && lead.followup_step !== 1;
  if (startSequence) {
    await env.DB.prepare(`UPDATE leads SET status = 'new', followup_step = 1, next_followup_at = ?, updated_at = ? WHERE id = ?`)
      .bind(addDays(new Date(), 2), nowIso(), lead.id).run();
  }
  const markUrl = await contactedUrl(env, lead.id);
  ctx.waitUntil((async () => {
    // Everyone who sends a message gets a confirmation (the site promises one), even a returning lead.
    // Only new or inactive leads also start the day-2 / day-7 follow-ups (handled above).
    await sendMail(env, 'thank_you', lead.id, thankYou(env, lead, unsubUrl(env, lead)));
    await sendMail(env, 'alert_enquiry', lead.id, alertNewEnquiry(env, lead, f.message, isNew, markUrl));
    if (alertTitle !== null) await notifyHanieh(env, `${alertTitle ?? '📩 New enquiry'}\n${lead.name ?? ''} · ${lead.email}${lead.phone ? ' · ' + lead.phone : ''}\nTopic: ${f.topic}\n\n${f.message.slice(0, 1500)}\n\nMark contacted: ${markUrl}`);
  })());
  return lead;
}

/** POST /api/contact */
export async function handleContact(req: Request, env: Env, ctx: ExecutionContext) {
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: 'Invalid request.' }, 400); }
  const f = await parseEnquiry(req, env, body);
  if ('error' in f) return f.silent ? json({ ok: true }) : json({ error: f.error }, 400);
  await saveEnquiry(env, ctx, f, 'form', clean(req.headers.get('referer'), 300));
  return json({ ok: true });
}

/** Cron: send day-2 and day-7 follow-ups that are due. */
export async function runFollowUps(env: Env) {
  const due = await env.DB.prepare(`SELECT * FROM leads WHERE status = 'new' AND unsubscribed_at IS NULL
      AND next_followup_at IS NOT NULL AND next_followup_at <= ? AND followup_step IN (1, 2) LIMIT 10`)
    .bind(nowIso()).all<Lead>();
  for (const lead of due.results) {
    const step = (lead.followup_step + 1) as 2 | 3;
    const next = step === 2 ? addDays(new Date(), 5) : null; // day 2, then day 7, then stop
    await env.DB.prepare('UPDATE leads SET followup_step = ?, next_followup_at = ?, updated_at = ? WHERE id = ?')
      .bind(step, next, nowIso(), lead.id).run();
    await sendMail(env, `followup_${step}`, lead.id, followUp(env, lead, step, unsubUrl(env, lead)));
  }
  return due.results.length;
}

/** GET/POST /u/:token — unsubscribe from follow-up emails. */
export async function handleUnsubscribe(req: Request, env: Env, token: string) {
  const lead = await env.DB.prepare('SELECT id, lang FROM leads WHERE unsub_token = ?').bind(token).first<{ id: number; lang: string }>();
  // GET shows a button (so email link-scanners can't unsubscribe people by accident);
  // POST does the unsubscribe (the button, or one-click from Gmail/Outlook).
  if (req.method === 'POST' && lead) {
    await env.DB.prepare('UPDATE leads SET unsubscribed_at = COALESCE(unsubscribed_at, ?), next_followup_at = NULL, updated_at = ? WHERE id = ?')
      .bind(nowIso(), nowIso(), lead.id).run();
  }
  if (req.method === 'POST' && !(req.headers.get('accept') ?? '').includes('text/html')) return new Response('OK');
  const fa = lead?.lang === 'fa';
  const done = req.method === 'POST';
  const msg = !lead ? (fa ? 'این لینک معتبر نیست.' : 'This link is not valid.')
    : done ? (fa ? 'اشتراک شما لغو شد. دیگر ایمیل پیگیری دریافت نخواهید کرد.' : "You're unsubscribed. You won't get any more follow-up emails.")
    : (fa ? 'آیا می‌خواهید دیگر ایمیل پیگیری دریافت نکنید؟' : 'Stop receiving follow-up emails from Hanieh Khakbiz?');
  const btn = lead && !done
    ? `<form method="post"><button style="font:inherit;font-weight:700;padding:12px 20px;border:0;border-radius:4px;background:#13233D;color:#fff;cursor:pointer">${fa ? 'لغو اشتراک' : 'Unsubscribe'}</button></form>` : '';
  return new Response(`<!doctype html><html lang="${fa ? 'fa' : 'en'}" dir="${fa ? 'rtl' : 'ltr'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Unsubscribe</title>
<body style="font-family:system-ui,sans-serif;background:#F4F1EC;margin:0;display:grid;place-items:center;min-height:100vh"><main style="background:#fff;border-top:4px solid #B9975B;padding:32px;max-width:440px;margin:16px"><p style="font-size:18px">${msg}</p>${btn}<p><a href="/">${fa ? 'بازگشت به سایت' : 'Back to the website'}</a></p></main></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}
