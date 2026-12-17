import { type Env, isDev } from './env';
import { esc, nowIso, emailList } from './util';
import { sendMail, dailyDigest } from './email';
import type { Lead } from './leads';

// ─────────────────────────────────────────────────────────────
//  How we know a lead has been contacted:
//   1. "Mark as contacted" button in Hanieh's emails (signed link, no login)
//   2. The lead replies to any email → follow-ups stop automatically
//   3. A morning email to Hanieh listing anyone still waiting
// ─────────────────────────────────────────────────────────────

async function hmac(env: Env, msg: string) {
  const secret = env.LINK_SECRET || (isDev(env) ? 'dev-secret' : '');
  if (!secret) throw new Error('LINK_SECRET is not set');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 32);
}

/** Link Hanieh can click to mark a lead as contacted (valid for 30 days). */
export async function contactedUrl(env: Env, leadId: number) {
  const exp = Math.floor(Date.now() / 1000) + 30 * 86400;
  try {
    return `${env.SITE_URL}/m/${leadId}/${exp}/${await hmac(env, `contacted:${leadId}:${exp}`)}`;
  } catch (e) {
    // Without LINK_SECRET, fall back to the dashboard page so a new lead never fails to save.
    console.log('contacted_link_unavailable', String(e));
    return `${env.SITE_URL}/admin/lead/${leadId}`;
  }
}

function shell(body: string) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Lead update</title>
<body style="font-family:system-ui,sans-serif;background:#F4F1EC;margin:0;display:grid;place-items:center;min-height:100vh"><main style="background:#fff;border-top:4px solid #B9975B;padding:32px;max-width:460px;margin:16px">${body}</main></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } });
}

/** GET shows a confirm button (so email link-scanners can't click it); POST marks the lead. */
export async function handleMarkContacted(req: Request, env: Env, parts: string[]) {
  const [idStr, expStr, sig] = parts;
  const id = Number(idStr), exp = Number(expStr);
  const valid = Number.isInteger(id) && Number.isInteger(exp) && exp * 1000 > Date.now() && sig === await hmac(env, `contacted:${id}:${exp}`);
  if (!valid) return shell('<p>This link has expired or isn\'t valid. Please update the lead in the <a href="/admin">leads dashboard</a>.</p>');
  const lead = await env.DB.prepare('SELECT id, name, email, status FROM leads WHERE id = ?').bind(id).first<Pick<Lead, 'id' | 'name' | 'email' | 'status'>>();
  if (!lead) return shell('<p>This lead no longer exists.</p>');
  const who = esc(lead.name || lead.email);

  if (req.method === 'POST') {
    await env.DB.prepare(`UPDATE leads SET status = CASE WHEN status = 'new' THEN 'contacted' ELSE status END,
        contacted_at = COALESCE(contacted_at, ?), next_followup_at = NULL, updated_at = ? WHERE id = ?`)
      .bind(nowIso(), nowIso(), id).run();
    return shell(`<p style="font-size:18px"><strong>Done.</strong> ${who} is marked as contacted, so no more automatic follow-ups will go out.</p><p><a href="/admin/lead/${id}">Open in the leads dashboard</a></p>`);
  }
  if (lead.status !== 'new') {
    return shell(`<p style="font-size:18px">${who} is already marked as <strong>${esc(lead.status)}</strong>. Nothing to do.</p><p><a href="/admin/lead/${id}">Open in the leads dashboard</a></p>`);
  }
  return shell(`<p style="font-size:18px">Mark <strong>${who}</strong> as contacted?</p><p style="color:#3D4757">This stops the automatic follow-up emails to them.</p>
<form method="post"><button style="font:inherit;font-weight:700;padding:12px 20px;border:0;border-radius:4px;background:#13233D;color:#fff;cursor:pointer">Yes, mark as contacted</button></form>`);
}

/**
 * Runs for every email sent to contact@ (Cloudflare Email Routing → this Worker).
 * If it's from a lead, stop their follow-ups and note the reply. Then deliver it to Hanieh as usual.
 */
export async function handleInboundEmail(message: ForwardableEmailMessage, env: Env) {
  const from = (message.from || '').toLowerCase().trim();
  try {
    const lead = await env.DB.prepare('SELECT id FROM leads WHERE email = ?').bind(from).first<{ id: number }>();
    if (lead) {
      // Status stays as it is ("new" = still waiting for Hanieh), so it shows in her morning list.
      await env.DB.prepare(`UPDATE leads SET replied_at = ?, next_followup_at = NULL,
          followup_step = CASE WHEN followup_step < 3 THEN 3 ELSE followup_step END, updated_at = ? WHERE id = ?`)
        .bind(nowIso(), nowIso(), lead.id).run();
    }
  } catch (e) { console.error('inbound email lookup failed', e); }
  // Always deliver the email (to every address in FORWARD_TO), even if the lookup failed.
  for (const addr of emailList(env.FORWARD_TO)) {
    try { await message.forward(addr); } catch (e) { console.error('forward failed', addr, e); }
  }
}

/** Cron (hourly): at 8 am Vancouver time, email Hanieh a list of leads still waiting for her. */
export async function runDailyDigest(env: Env, force = false) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: env.TIMEZONE, hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date());
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  const today = `${parts.find((p) => p.type === 'year')?.value}-${parts.find((p) => p.type === 'month')?.value}-${parts.find((p) => p.type === 'day')?.value}`;
  if (!force && hour !== 8) return 0;
  const last = await env.DB.prepare("SELECT value FROM settings WHERE key = 'digest_day'").first<{ value: string }>();
  if (!force && last?.value === today) return 0;
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('digest_day', ?)").bind(today).run();

  // "Waiting" = still new and at least 12 hours old (newer ones were just alerted).
  const waiting = await env.DB.prepare(`SELECT * FROM leads WHERE status = 'new' AND created_at <= ? ORDER BY created_at LIMIT 30`)
    .bind(new Date(Date.now() - 12 * 3600_000).toISOString()).all<Lead & { replied_at: string | null }>();
  if (!waiting.results.length) return 0;
  const items = await Promise.all(waiting.results.map(async (l) => ({ lead: l, markUrl: await contactedUrl(env, l.id) })));
  await sendMail(env, 'digest', null, dailyDigest(env, items));
  return items.length;
}
