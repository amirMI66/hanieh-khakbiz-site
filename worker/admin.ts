import type { Env } from './env';
import { html, esc, nowIso, sameOrigin, clean } from './util';
import { fmtTime } from './email';
import { syncCalendly } from './calendly';
import type { Lead } from './leads';
import { runDailyDigest } from './tracking';
import { connectTelegram, getLiveMode, isOnline, telegramReady } from './telegram';

type LeadRow = Lead & { replied_at: string | null; contacted_at: string | null };

const STATUSES = ['new', 'contacted', 'booked', 'client', 'closed'] as const;
const TOPICS: Record<string, string> = { life: 'Life insurance', living: 'Living benefits', retirement: 'Retirement', resp: 'RESP', disability: 'Disability', other: 'Other' };

const shortDate = (env: Env, iso: string | null) => iso
  ? new Intl.DateTimeFormat('en-CA', { timeZone: env.TIMEZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
  : '—';

function page(title: string, user: string, body: string) {
  return html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Leads</title>
<style>
body{margin:0;font:15px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;background:#F4F1EC;color:#121826}
header{background:#13233D;color:#fff;border-bottom:3px solid #B9975B}
header .in{max-width:1200px;margin:0 auto;padding:14px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
header a{color:#fff;text-decoration:none;font-weight:700}
header small{color:#C9D2DE}
main{max-width:1200px;margin:0 auto;padding:24px 20px 60px}
h1{font:500 28px Georgia,serif;margin:0 0 16px}h2{font:500 20px Georgia,serif;margin:28px 0 10px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:20px}
.stat{background:#fff;padding:14px 16px;border-top:3px solid #B9975B}.stat b{display:block;font-size:26px;color:#13233D}
.card{background:#fff;padding:18px;margin-bottom:16px;overflow-x:auto}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:9px 10px;border-bottom:1px solid #E6E1D8;vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#6B7482}
a{color:#13233D}.muted{color:#6B7482}
.pill{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700;background:#E6E1D8}
.s-new{background:#F4EBDA;color:#7E5F2C}.s-contacted{background:#E1ECEC;color:#2F5D62}.s-booked{background:#13233D;color:#fff}.s-client{background:#2F5D62;color:#fff}.s-closed{background:#E6E1D8;color:#3D4757}
.filters{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;align-items:center}
.filters a{padding:6px 12px;border-radius:999px;background:#fff;text-decoration:none;font-weight:600}.filters a.on{background:#13233D;color:#fff}
input,select,textarea{font:inherit;padding:8px 10px;border:1px solid #CDD3DC;border-radius:4px;background:#fff}
textarea{width:100%;min-height:110px}
button,.btn{font:inherit;font-weight:700;padding:9px 16px;border-radius:4px;border:0;background:#13233D;color:#fff;cursor:pointer;text-decoration:none;display:inline-block}
.btn-light{background:#fff;color:#13233D;border:1px solid #13233D}.danger{background:#A33A2B}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}
dl{display:grid;grid-template-columns:120px 1fr;gap:6px 12px;margin:0}dt{color:#6B7482}dd{margin:0}
.msg{white-space:pre-wrap;background:#F4F1EC;padding:10px 12px;margin:6px 0 12px}
</style></head><body><header><div class="in"><a href="/admin">Hanieh Khakbiz · Leads</a><small>Signed in as ${esc(user)}</small></div></header><main>${body}</main></body></html>`);
}

const pill = (s: string) => `<span class="pill s-${esc(s)}">${esc(s)}</span>`;

async function list(req: Request, env: Env, user: string) {
  const url = new URL(req.url);
  const status = url.searchParams.get('status') ?? '';
  const q = clean(url.searchParams.get('q'), 100);
  const where: string[] = []; const args: unknown[] = [];
  if (STATUSES.includes(status as never)) { where.push('status = ?'); args.push(status); }
  if (q) { where.push('(name LIKE ? OR email LIKE ? OR phone LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const leads = await env.DB.prepare(`SELECT * FROM leads ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC LIMIT 300`)
    .bind(...args).all<LeadRow>();

  const counts = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM leads GROUP BY status').all<{ status: string; n: number }>();
  const c = Object.fromEntries(counts.results.map((r) => [r.status, r.n]));
  const week = await env.DB.prepare("SELECT COUNT(*) AS n FROM leads WHERE created_at >= ?").bind(new Date(Date.now() - 7 * 86_400_000).toISOString()).first<{ n: number }>();
  const upcoming = await env.DB.prepare(`SELECT b.*, l.name, l.email, l.id AS lid FROM bookings b LEFT JOIN leads l ON l.id = b.lead_id
      WHERE b.status = 'active' AND b.start_time >= ? ORDER BY b.start_time LIMIT 10`).bind(nowIso())
    .all<{ lid: number; name: string; email: string; start_time: string; event_name: string; location: string | null }>();

  const filt = ['', ...STATUSES].map((s) => `<a class="${s === status ? 'on' : ''}" href="/admin${s ? '?status=' + s : ''}">${s || 'All'}${s ? ` (${c[s] ?? 0})` : ''}</a>`).join('');
  const rows = leads.results.map((l) => `<tr>
    <td><a href="/admin/lead/${l.id}"><b>${esc(l.name || '(no name)')}</b></a><br><span class="muted">${esc(l.email)}</span></td>
    <td>${esc(l.phone || '—')}</td><td>${esc(TOPICS[l.topic || ''] || '—')}</td><td>${l.lang === 'fa' ? 'Farsi' : 'English'}</td>
    <td>${pill(l.status)}${l.replied_at ? '<br><span class="muted">replied by email</span>' : ''}${l.unsubscribed_at ? '<br><span class="muted">unsubscribed</span>' : ''}</td>
    <td>${esc(l.source)}</td><td>${shortDate(env, l.created_at)}</td>
    <td>${l.next_followup_at ? shortDate(env, l.next_followup_at) : '<span class="muted">—</span>'}</td></tr>`).join('');

  const up = upcoming.results.length
    ? `<table><tr><th>When</th><th>Who</th><th>Call</th></tr>${upcoming.results.map((b) => `<tr><td>${esc(fmtTime(env, b.start_time, 'en'))}</td><td><a href="/admin/lead/${b.lid}">${esc(b.name || b.email)}</a></td><td>${esc(b.event_name)}${b.location ? `<br><span class="muted">${esc(b.location)}</span>` : ''}</td></tr>`).join('')}</table>`
    : '<p class="muted">No upcoming calls.</p>';

  return page('Leads', user, `<h1>Leads</h1>
<div class="stats"><div class="stat"><b>${week?.n ?? 0}</b>New this week</div><div class="stat"><b>${c.new ?? 0}</b>Waiting for a reply</div>
<div class="stat"><b>${upcoming.results.length}</b>Upcoming calls</div><div class="stat"><b>${c.client ?? 0}</b>Clients</div></div>
<h2>Upcoming calls</h2><div class="card">${up}
<form method="post" action="/admin/sync" style="margin-top:10px;display:inline-block"><button class="btn-light" type="submit">Check Calendly now</button></form>
<form method="post" action="/admin/digest" style="margin-top:10px;display:inline-block"><button class="btn-light" type="submit">Email me the waiting list now</button></form>
${new URL(req.url).searchParams.has('sent') ? '<span class="muted"> Sent (if anyone is waiting).</span>' : ''}</div>
<h2>Live chat</h2><div class="card">
<p>Telegram: ${telegramReady(env) ? '<b>set up</b>' : '<b>not set up yet</b> (see README)'} · Mode: <b>${await getLiveMode(env)}</b> · Right now: <b>${(await isOnline(env)) ? 'available' : 'away'}</b></p>
<p class="muted" style="font-size:13px">Hanieh changes this from Telegram with /online, /away or /auto.</p>
<form method="post" action="/admin/telegram" style="display:inline-block"><button class="btn-light" type="submit">Connect Telegram bot</button></form>
${new URL(req.url).searchParams.get('tg') ? `<p>${esc(new URL(req.url).searchParams.get('tg'))}</p>` : ''}</div>
<h2>All leads</h2>
<div class="filters">${filt}<form method="get" action="/admin" style="margin-left:auto;display:flex;gap:6px">${status ? `<input type="hidden" name="status" value="${esc(status)}">` : ''}<input name="q" value="${esc(q)}" placeholder="Search name, email, phone"><button type="submit">Search</button></form>
<a class="btn-light btn" href="/admin/export.csv">Export CSV</a></div>
<div class="card"><table><tr><th>Name</th><th>Phone</th><th>Topic</th><th>Language</th><th>Status</th><th>Source</th><th>Added</th><th>Next follow-up</th></tr>${rows || '<tr><td colspan="8" class="muted">No leads yet.</td></tr>'}</table></div>`);
}

async function detail(env: Env, user: string, id: number, saved = false) {
  const l = await env.DB.prepare('SELECT * FROM leads WHERE id = ?').bind(id).first<LeadRow>();
  if (!l) return page('Not found', user, '<h1>Lead not found</h1><p><a href="/admin">Back to leads</a></p>');
  const enq = await env.DB.prepare('SELECT * FROM enquiries WHERE lead_id = ? ORDER BY created_at DESC').bind(id).all<{ topic: string; message: string; created_at: string }>();
  const bk = await env.DB.prepare('SELECT * FROM bookings WHERE lead_id = ? ORDER BY start_time DESC').bind(id).all<{ event_name: string; start_time: string; status: string; location: string | null }>();
  const mails = await env.DB.prepare('SELECT * FROM email_log WHERE lead_id = ? ORDER BY sent_at DESC LIMIT 50').bind(id).all<{ kind: string; subject: string; ok: number; error: string | null; sent_at: string; to_email: string }>();

  const opts = STATUSES.map((s) => `<option value="${s}" ${s === l.status ? 'selected' : ''}>${s}</option>`).join('');
  const seq = l.unsubscribed_at ? 'Unsubscribed — no follow-ups.'
    : l.next_followup_at ? `Next automatic follow-up: ${shortDate(env, l.next_followup_at)} (stops when status is not “new”).`
    : 'No follow-ups scheduled.';

  return page(l.name || l.email, user, `<p><a href="/admin">← All leads</a></p>
<h1>${esc(l.name || '(no name)')} ${pill(l.status)}</h1>${saved ? '<p class="pill s-contacted">Saved</p>' : ''}
<div class="grid">
<div class="card"><dl>
<dt>Email</dt><dd><a href="mailto:${esc(l.email)}">${esc(l.email)}</a></dd>
<dt>Phone</dt><dd>${l.phone ? `<a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>` : '—'}</dd>
<dt>Topic</dt><dd>${esc(TOPICS[l.topic || ''] || '—')}</dd>
<dt>Language</dt><dd>${l.lang === 'fa' ? 'Farsi' : 'English'}</dd>
<dt>Source</dt><dd>${esc(l.source)}</dd>
<dt>Consent</dt><dd>${l.consent_at ? shortDate(env, l.consent_at) : '—'}</dd>
<dt>Added</dt><dd>${shortDate(env, l.created_at)}</dd>
<dt>Contacted</dt><dd>${l.contacted_at ? shortDate(env, l.contacted_at) : '—'}</dd>
<dt>Replied</dt><dd>${l.replied_at ? shortDate(env, l.replied_at) + ' (by email)' : '—'}</dd>
<dt>Follow-ups</dt><dd>${esc(seq)}</dd>
</dl></div>
<form class="card" method="post" action="/admin/lead/${l.id}">
<input type="hidden" name="action" value="update">
<label>Status<br><select name="status">${opts}</select></label>
<p class="muted" style="font-size:13px">Changing status from “new” stops the automatic follow-up emails.</p>
<label>Notes<br><textarea name="notes">${esc(l.notes || '')}</textarea></label>
<p><button type="submit">Save</button></p></form>
</div>
<h2>Messages</h2><div class="card">${enq.results.map((e) => `<div><span class="muted">${shortDate(env, e.created_at)} · ${esc(TOPICS[e.topic] || e.topic)}</span><div class="msg">${esc(e.message || '(no message)')}</div></div>`).join('') || '<p class="muted">None.</p>'}</div>
<h2>Calls</h2><div class="card">${bk.results.length ? `<table><tr><th>When</th><th>Call</th><th>Status</th></tr>${bk.results.map((b) => `<tr><td>${esc(fmtTime(env, b.start_time, 'en'))}</td><td>${esc(b.event_name)}${b.location ? `<br><span class="muted">${esc(b.location)}</span>` : ''}</td><td>${esc(b.status)}</td></tr>`).join('')}</table>` : '<p class="muted">No bookings.</p>'}</div>
<h2>Emails sent</h2><div class="card">${mails.results.length ? `<table><tr><th>When</th><th>Type</th><th>Subject</th><th>Result</th></tr>${mails.results.map((m) => `<tr><td>${shortDate(env, m.sent_at)}</td><td>${esc(m.kind)}</td><td>${esc(m.subject)}<br><span class="muted">to ${esc(m.to_email)}</span></td><td>${m.ok ? 'Sent' : `<span style="color:#A33A2B">Failed</span> <span class="muted">${esc(m.error)}</span>`}</td></tr>`).join('')}</table>` : '<p class="muted">None.</p>'}</div>
<h2>Delete</h2><form class="card" method="post" action="/admin/lead/${l.id}">
<input type="hidden" name="action" value="delete">
<p>Permanently delete this person and all their messages, calls and email history (for example, if they ask you to remove their information). This can't be undone.</p>
<label><input type="checkbox" name="confirm" value="yes" required> Yes, delete ${esc(l.name || l.email)} permanently</label>
<p><button class="danger" type="submit">Delete lead</button></p></form>`);
}

async function exportCsv(env: Env) {
  const rows = await env.DB.prepare('SELECT id, name, email, phone, lang, topic, source, status, consent_at, unsubscribed_at, created_at, notes FROM leads ORDER BY created_at DESC').all<Record<string, unknown>>();
  const cols = ['id', 'name', 'email', 'phone', 'lang', 'topic', 'source', 'status', 'consent_at', 'unsubscribed_at', 'created_at', 'notes'];
  const cell = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
    return `"${s.replace(/"/g, '""')}"`;
  };
  const csv = [cols.join(','), ...rows.results.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
  return new Response('﻿' + csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`, 'cache-control': 'no-store' } });
}

export async function handleAdmin(req: Request, env: Env, user: string) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/$/, '');

  if (req.method === 'POST' && !sameOrigin(req)) return html('Forbidden', 403);

  if (path === '/admin' && req.method === 'GET') return list(req, env, user);
  if (path === '/admin/export.csv') return exportCsv(env);
  if (path === '/admin/sync' && req.method === 'POST') {
    try { await syncCalendly(env); } catch (e) { console.error(e); }
    return Response.redirect(new URL('/admin', req.url).href, 303);
  }
  if (path === '/admin/telegram' && req.method === 'POST') {
    const msg = await connectTelegram(env);
    return Response.redirect(new URL(`/admin?tg=${encodeURIComponent(msg)}`, req.url).href, 303);
  }
  if (path === '/admin/digest' && req.method === 'POST') {
    await runDailyDigest(env, true);
    return Response.redirect(new URL('/admin?sent=1', req.url).href, 303);
  }
  const m = /^\/admin\/lead\/(\d+)$/.exec(path);
  if (m) {
    const id = Number(m[1]);
    if (req.method === 'POST') {
      const f = await req.formData();
      if (f.get('action') === 'delete' && f.get('confirm') === 'yes') {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM enquiries WHERE lead_id = ?').bind(id),
          env.DB.prepare('DELETE FROM bookings WHERE lead_id = ?').bind(id),
          env.DB.prepare('DELETE FROM email_log WHERE lead_id = ?').bind(id),
          env.DB.prepare('DELETE FROM leads WHERE id = ?').bind(id),
        ]);
        return Response.redirect(new URL('/admin', req.url).href, 303);
      }
      const status = String(f.get('status'));
      const notes = clean(f.get('notes'), 5000);
      if (STATUSES.includes(status as never)) {
        await env.DB.prepare(`UPDATE leads SET status = ?, notes = ?, updated_at = ?,
            contacted_at = CASE WHEN ? != 'new' AND contacted_at IS NULL THEN ? ELSE contacted_at END,
            next_followup_at = CASE WHEN ? = 'new' THEN next_followup_at ELSE NULL END WHERE id = ?`)
          .bind(status, notes, nowIso(), status, nowIso(), status, id).run();
      }
      return Response.redirect(new URL(`/admin/lead/${id}?saved=1`, req.url).href, 303);
    }
    return detail(env, user, id, url.searchParams.has('saved'));
  }
  return html('Not found', 404);
}
