import type { Env } from './env';
import { json, clean, nowIso, randomToken } from './util';
import { parseEnquiry, saveEnquiry } from './leads';
import { isOnline, tgSend } from './telegram';

// ─────────────────────────────────────────────────────────────
//  Website side of the chat:
//   POST /api/chat/lead    "Get a free quote" / offline message → saved as a lead
//   POST /api/live/status  is Hanieh available right now?
//   POST /api/live/start   start a live chat (creates the lead too)
//   POST /api/live/send    visitor message → Hanieh's Telegram
//   POST /api/live/poll    new messages from Hanieh
//   POST /api/live/end     visitor closes the chat
// ─────────────────────────────────────────────────────────────

const TOPIC_LABEL: Record<string, string> = { life: 'Life insurance', living: 'Living benefits', retirement: 'Retirement', resp: 'RESP', disability: 'Disability', other: 'General' };

function transcriptOf(body: Record<string, unknown>) {
  const t = Array.isArray(body.transcript) ? body.transcript : [];
  return t.slice(-12)
    .map((m: { role?: string; content?: string }) => `${m.role === 'user' ? 'Visitor' : 'Bot'}: ${clean(m.content, 400)}`)
    .join('\n');
}

async function body(req: Request) {
  try { return (await req.json()) as Record<string, unknown>; } catch { return null; }
}

/** POST /api/chat/lead */
export async function handleChatLead(req: Request, env: Env, ctx: ExecutionContext) {
  const b = await body(req);
  if (!b) return json({ error: 'Invalid request.' }, 400);
  const f = await parseEnquiry(req, env, b);
  if ('error' in f) return f.silent ? json({ ok: true }) : json({ error: f.error }, 400);
  const kind = b.kind === 'offline' ? 'offline' : 'quote';
  const transcript = transcriptOf(b);
  f.message = [
    kind === 'quote' ? 'Asked for a free quote in the website chat.' : 'Left a message in the website chat (Hanieh was away).',
    f.message ? `Message: ${f.message}` : '',
    transcript ? `\nChat so far:\n${transcript}` : '',
  ].filter(Boolean).join('\n').slice(0, 3000);
  await saveEnquiry(env, ctx, f, 'chat', clean(req.headers.get('referer'), 300),
    kind === 'quote' ? '💬 New quote request from the chat' : '💬 New message from the chat (you were away)');
  return json({ ok: true });
}

/** POST /api/live/status */
export async function handleLiveStatus(env: Env) {
  return json({ online: await isOnline(env) });
}

async function session(env: Env, b: Record<string, unknown>) {
  const sid = Number(b.sid);
  const token = String(b.token ?? '');
  if (!Number.isInteger(sid) || token.length < 20) return null;
  const s = await env.DB.prepare('SELECT * FROM live_sessions WHERE id = ?').bind(sid)
    .first<{ id: number; token: string; status: string; name: string; email: string; created_at: string; last_hanieh_at: string | null }>();
  return s && s.token === token ? s : null;
}

/** POST /api/live/start */
export async function handleLiveStart(req: Request, env: Env, ctx: ExecutionContext) {
  const b = await body(req);
  if (!b) return json({ error: 'Invalid request.' }, 400);
  const f = await parseEnquiry(req, env, b);
  if ('error' in f) return f.silent ? json({ offline: true }) : json({ error: f.error }, 400);
  const question = f.message;
  const transcript = transcriptOf(b);

  if (!(await isOnline(env))) {
    // Hanieh is away: save it as a lead; she'll reply by email or phone.
    f.message = ['Wanted to chat live, but Hanieh was away.', question ? `Question: ${question}` : '', transcript ? `\nChat so far:\n${transcript}` : '']
      .filter(Boolean).join('\n').slice(0, 3000);
    await saveEnquiry(env, ctx, f, 'chat', clean(req.headers.get('referer'), 300), '💬 Missed live chat (you were away)');
    return json({ offline: true });
  }

  f.message = ['Started a live chat on the website.', question ? `First question: ${question}` : '', transcript ? `\nChat so far:\n${transcript}` : '']
    .filter(Boolean).join('\n').slice(0, 3000);
  // The Telegram message below is the alert, so saveEnquiry doesn't send a second one.
  const lead = await saveEnquiry(env, ctx, f, 'chat', clean(req.headers.get('referer'), 300), null);
  const token = randomToken(24);
  const s = await env.DB.prepare('INSERT INTO live_sessions (lead_id, token, name, email, last_visitor_at) VALUES (?,?,?,?,?) RETURNING id')
    .bind(lead.id, token, f.name, f.email, nowIso()).first<{ id: number }>();
  const intro = `🟢 Live chat #${s!.id} from the website\n${f.name} · ${f.email}${f.phone ? ' · ' + f.phone : ''}\nTopic: ${TOPIC_LABEL[f.topic] ?? f.topic}${f.lang === 'fa' ? ' · prefers Farsi' : ''}` +
    (transcript ? `\n\nAsked the bot:\n${transcript.slice(-900)}` : '') +
    (question ? `\n\n${f.name}: ${question}` : '') +
    `\n\n↩️ Tap Reply on this message to answer. /end (as a reply) closes the chat.`;
  const tgId = await tgSend(env, intro);
  await env.DB.prepare("INSERT INTO live_messages (session_id, sender, text, tg_message_id) VALUES (?, 'visitor', ?, ?)")
    .bind(s!.id, question || '(started a chat)', tgId).run();
  return json({ sid: s!.id, token });
}

/** POST /api/live/send */
export async function handleLiveSend(req: Request, env: Env) {
  const b = await body(req);
  if (!b) return json({ error: 'Invalid request.' }, 400);
  const s = await session(env, b);
  if (!s) return json({ error: 'This chat has expired. Please start a new one.' }, 404);
  if (s.status !== 'open') return json({ error: 'This chat has ended.' }, 409);
  const text = clean(b.text, 1000);
  if (!text) return json({ error: 'Please type a message.' }, 400);
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM live_messages WHERE session_id = ? AND sender = 'visitor'").bind(s.id).first<{ n: number }>();
  if ((count?.n ?? 0) > 80) return json({ error: 'This chat has reached its limit. Hanieh will follow up by email.' }, 429);
  // Thread under the last Telegram message of this chat, so it's easy to follow on her phone.
  const last = await env.DB.prepare('SELECT tg_message_id FROM live_messages WHERE session_id = ? AND tg_message_id IS NOT NULL ORDER BY id DESC LIMIT 1')
    .bind(s.id).first<{ tg_message_id: number }>();
  const tgId = await tgSend(env, `💬 #${s.id} ${s.name}: ${text}`, { replyTo: last?.tg_message_id });
  const row = await env.DB.prepare("INSERT INTO live_messages (session_id, sender, text, tg_message_id) VALUES (?, 'visitor', ?, ?) RETURNING id")
    .bind(s.id, text, tgId).first<{ id: number }>();
  await env.DB.prepare('UPDATE live_sessions SET last_visitor_at = ? WHERE id = ?').bind(nowIso(), s.id).run();
  return json({ ok: true, id: row!.id, delivered: tgId !== null });
}

/** POST /api/live/poll */
export async function handleLivePoll(req: Request, env: Env) {
  const b = await body(req);
  if (!b) return json({ error: 'Invalid request.' }, 400);
  const s = await session(env, b);
  if (!s) return json({ error: 'expired' }, 404);
  const after = Number(b.after) || 0;
  // full=true (after a page reload) returns the whole conversation, the visitor's own messages included.
  const rows = await env.DB.prepare(`SELECT id, sender, text FROM live_messages WHERE session_id = ? AND id > ? ${b.full ? '' : "AND sender != 'visitor'"} ORDER BY id LIMIT 100`)
    .bind(s.id, after).all<{ id: number; sender: string; text: string }>();
  return json({ messages: rows.results, status: s.status, answered: !!s.last_hanieh_at });
}

/** POST /api/live/end */
export async function handleLiveEnd(req: Request, env: Env) {
  const b = await body(req);
  if (!b) return json({ ok: true });
  const s = await session(env, b);
  if (s && s.status === 'open') {
    await env.DB.prepare("UPDATE live_sessions SET status = 'closed' WHERE id = ?").bind(s.id).run();
    await tgSend(env, `⚪ ${s.name} closed chat #${s.id}.`);
  }
  return json({ ok: true });
}
