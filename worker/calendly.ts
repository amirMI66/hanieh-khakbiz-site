import type { Env } from './env';
import { json, nowIso } from './util';
import { upsertLead, type Lead } from './leads';
import { sendMail, alertBooking, meetingReminder } from './email';

// Uses Calendly's API with a personal access token. Reading your own
// events works on the free Calendly plan, so no webhooks or paid plan needed.

const INVITEE_RE = /^https:\/\/api\.calendly\.com\/scheduled_events\/([A-Za-z0-9-]+)\/invitees\/([A-Za-z0-9-]+)$/;

async function cal<T>(env: Env, url: string): Promise<T> {
  const base = env.CALENDLY_API_BASE || 'https://api.calendly.com'; // override only for local testing
  const r = await fetch(base + url, {
    headers: { authorization: `Bearer ${env.CALENDLY_TOKEN}`, 'content-type': 'application/json' },
  });
  if (!r.ok) throw new Error(`Calendly ${r.status} ${url}`);
  return r.json<T>();
}

interface CalEvent { uri: string; name: string; status: string; start_time: string; end_time: string; location?: { type?: string; location?: string; join_url?: string } }
interface CalInvitee { uri: string; email: string; name: string; status: string; cancel_url?: string; reschedule_url?: string; text_reminder_number?: string | null; questions_and_answers?: { question: string; answer: string }[] }

function describeLocation(loc: CalEvent['location']) {
  if (!loc) return null;
  if (loc.join_url) return `Video call: ${loc.join_url}`;
  if (loc.type === 'outbound_call') return 'Phone call (Hanieh will call you)';
  if (loc.type === 'inbound_call') return `Phone call: ${loc.location ?? ''}`.trim();
  if (loc.type === 'physical') return loc.location ?? 'In person';
  return loc.location ?? null;
}

/** Save one booking (and its lead). Sends Hanieh an alert the first time we see it, or when it's canceled. */
async function saveBooking(env: Env, ev: CalEvent, inv: CalInvitee) {
  const email = inv.email.toLowerCase();
  const { lead } = await upsertLead(env, { email, name: inv.name, source: 'calendly' });
  const status = ev.status === 'canceled' || inv.status === 'canceled' ? 'canceled' : 'active';
  const prev = await env.DB.prepare('SELECT id, status, notified_at FROM bookings WHERE invitee_uri = ?').bind(inv.uri)
    .first<{ id: number; status: string; notified_at: string | null }>();
  const row = {
    event_name: ev.name, start_time: ev.start_time, end_time: ev.end_time, location: describeLocation(ev.location),
    cancel_url: inv.cancel_url ?? null, reschedule_url: inv.reschedule_url ?? null,
  };
  if (prev) {
    await env.DB.prepare(`UPDATE bookings SET status=?, event_name=?, start_time=?, end_time=?, location=?, cancel_url=?, reschedule_url=?, updated_at=? WHERE id=?`)
      .bind(status, row.event_name, row.start_time, row.end_time, row.location, row.cancel_url, row.reschedule_url, nowIso(), prev.id).run();
  } else {
    await env.DB.prepare(`INSERT INTO bookings (lead_id, invitee_uri, event_uri, event_name, start_time, end_time, location, status, cancel_url, reschedule_url)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .bind(lead.id, inv.uri, ev.uri, row.event_name, row.start_time, row.end_time, row.location, status, row.cancel_url, row.reschedule_url).run();
  }

  if (status === 'active') {
    // A booked lead stops getting "please book" follow-ups.
    await env.DB.prepare(`UPDATE leads SET status = CASE WHEN status IN ('new','contacted','closed') THEN 'booked' ELSE status END,
        next_followup_at = NULL, updated_at = ? WHERE id = ?`).bind(nowIso(), lead.id).run();
    if (!prev) {
      await sendMail(env, 'alert_booking', lead.id, alertBooking(env, lead, row));
      await env.DB.prepare('UPDATE bookings SET notified_at = ? WHERE invitee_uri = ?').bind(nowIso(), inv.uri).run();
    }
  } else if (prev && prev.status === 'active') {
    await sendMail(env, 'alert_cancel', lead.id, alertBooking(env, lead, row, true));
  }
}

/** POST /api/booking — called by the page right after someone books in the embedded calendar. */
export async function handleBookingPing(req: Request, env: Env, ctx: ExecutionContext) {
  if (!env.CALENDLY_TOKEN) return json({ ok: false }, 202);
  let body: { invitee?: string };
  try { body = await req.json(); } catch { return json({ error: 'bad request' }, 400); }
  const m = INVITEE_RE.exec(String(body.invitee ?? ''));
  if (!m) return json({ error: 'bad request' }, 400);
  // We only trust what Calendly's API returns for this URI, never the browser.
  ctx.waitUntil((async () => {
    try {
      const inv = (await cal<{ resource: CalInvitee }>(env, `/scheduled_events/${m[1]}/invitees/${m[2]}`)).resource;
      const ev = (await cal<{ resource: CalEvent }>(env, `/scheduled_events/${m[1]}`)).resource;
      await saveBooking(env, ev, inv);
    } catch (e) { console.error('booking ping failed', e); }
  })());
  return json({ ok: true });
}

async function calendlyUser(env: Env) {
  const cached = await env.DB.prepare("SELECT value FROM settings WHERE key = 'calendly_user'").first<{ value: string }>();
  if (cached) return cached.value;
  const me = await cal<{ resource: { uri: string } }>(env, '/users/me');
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('calendly_user', ?)").bind(me.resource.uri).run();
  return me.resource.uri;
}

/** Cron: pull upcoming bookings from Calendly (catches bookings made anywhere, plus cancellations). */
export async function syncCalendly(env: Env) {
  if (!env.CALENDLY_TOKEN) return 0;
  const user = await calendlyUser(env);
  const min = new Date(Date.now() - 6 * 3600_000).toISOString();
  const max = new Date(Date.now() + 60 * 86_400_000).toISOString();
  const list = await cal<{ collection: CalEvent[] }>(env,
    `/scheduled_events?user=${encodeURIComponent(user)}&min_start_time=${min}&max_start_time=${max}&sort=start_time:asc&count=25`);
  let n = 0;
  for (const ev of list.collection) {
    // Skip events we already have with the same status and time (saves API calls).
    const known = await env.DB.prepare('SELECT status, start_time FROM bookings WHERE event_uri = ? LIMIT 1').bind(ev.uri)
      .first<{ status: string; start_time: string }>();
    const evStatus = ev.status === 'canceled' ? 'canceled' : 'active';
    if (known && known.status === evStatus && Date.parse(known.start_time) === Date.parse(ev.start_time)) continue;
    const uuid = ev.uri.split('/').pop();
    const invs = await cal<{ collection: CalInvitee[] }>(env, `/scheduled_events/${uuid}/invitees?count=10`);
    for (const inv of invs.collection) { await saveBooking(env, ev, inv); n++; }
  }
  return n;
}

/** Cron: reminder emails 24 hours and ~2 hours before each call. */
export async function runReminders(env: Env) {
  const now = Date.now();
  const rows = await env.DB.prepare(`SELECT b.*, l.name, l.email, l.lang, l.id AS lid FROM bookings b JOIN leads l ON l.id = b.lead_id
      WHERE b.status = 'active' AND b.start_time > ? AND b.start_time <= ?`)
    .bind(new Date(now).toISOString(), new Date(now + 25 * 3600_000).toISOString())
    .all<{ id: number; lid: number; name: string; email: string; lang: string; start_time: string; location: string | null; cancel_url: string | null; reschedule_url: string | null; reminder_24h_at: string | null; reminder_2h_at: string | null; created_at: string }>();
  let sent = 0;
  for (const b of rows.results) {
    const hoursAway = (Date.parse(b.start_time) - now) / 3600_000;
    const bookedHoursAgo = (now - Date.parse(b.created_at)) / 3600_000;
    const lead = { name: b.name, email: b.email, lang: b.lang };
    if (hoursAway <= 3 && !b.reminder_2h_at) {
      await env.DB.prepare('UPDATE bookings SET reminder_2h_at = ?, reminder_24h_at = COALESCE(reminder_24h_at, ?) WHERE id = ?').bind(nowIso(), nowIso(), b.id).run();
      if (bookedHoursAgo > 1) { await sendMail(env, 'reminder_2h', b.lid, meetingReminder(env, lead, b, '2h')); sent++; }
    } else if (hoursAway > 3 && !b.reminder_24h_at) {
      await env.DB.prepare('UPDATE bookings SET reminder_24h_at = ? WHERE id = ?').bind(nowIso(), b.id).run();
      if (bookedHoursAgo > 2) { await sendMail(env, 'reminder_24h', b.lid, meetingReminder(env, lead, b, '24h')); sent++; }
    }
  }
  return sent;
}

export type { Lead };
