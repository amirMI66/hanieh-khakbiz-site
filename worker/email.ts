import { type Env, isDev } from './env';
import { esc, emailList } from './util';

type Lang = 'en' | 'fa';
export interface Mail { to: string | string[]; subject: string; html: string; text: string; unsubUrl?: string }

/** Send one email through Resend and record it in email_log. */
export async function sendMail(env: Env, kind: string, leadId: number | null, mail: Mail) {
  const to = Array.isArray(mail.to) ? mail.to : [mail.to];
  let ok = true;
  let error: string | null = null;
  if (isDev(env) || !env.RESEND_API_KEY) {
    console.log(`[email:${kind}] to=${to.join(', ')} subject="${mail.subject}"\n${mail.text}\n`);
  } else {
    const headers: Record<string, string> = {};
    if (mail.unsubUrl) {
      headers['List-Unsubscribe'] = `<${mail.unsubUrl}>`;
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: env.FROM_EMAIL, to, reply_to: env.REPLY_TO,
          subject: mail.subject, html: mail.html, text: mail.text, headers,
        }),
      });
      if (!r.ok) { ok = false; error = `${r.status} ${(await r.text()).slice(0, 300)}`; }
    } catch (e) { ok = false; error = String(e).slice(0, 300); }
  }
  await env.DB.prepare('INSERT INTO email_log (lead_id, kind, to_email, subject, ok, error) VALUES (?,?,?,?,?,?)')
    .bind(leadId, kind, to.join(', '), mail.subject, ok ? 1 : 0, error).run();
  return ok;
}

// ───────────────────────── Layout ─────────────────────────

function layout(env: Env, lang: Lang, bodyHtml: string, unsubUrl?: string) {
  const rtl = lang === 'fa';
  const font = rtl ? "Vazirmatn, Tahoma, Arial, sans-serif" : "Georgia, 'Times New Roman', serif";
  const foot = rtl
    ? `هانیه خاکبیز · ${esc(env.BUSINESS_ADDRESS)}`
    : `Hanieh Khakbiz · ${esc(env.BUSINESS_ADDRESS)}`;
  const unsub = unsubUrl
    ? (rtl ? `<a href="${unsubUrl}" style="color:#6B7482">لغو اشتراک ایمیل‌ها</a>` : `<a href="${unsubUrl}" style="color:#6B7482">Unsubscribe</a> from these emails.`)
    : '';
  return `<!doctype html><html lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}"><body style="margin:0;background:#F4F1EC;padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-top:4px solid #B9975B">
<tr><td style="padding:28px 32px 8px;font-family:${font};font-size:20px;color:#13233D">${rtl ? 'هانیه خاکبیز' : 'Hanieh Khakbiz'}</td></tr>
<tr><td style="padding:8px 32px 28px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.6;color:#121826;text-align:${rtl ? 'right' : 'left'}">${bodyHtml}</td></tr>
</table>
<p style="max-width:560px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#6B7482;margin:16px auto 0;text-align:center">${foot}<br>${unsub}</p>
</td></tr></table></body></html>`;
}

// Plain, personal-looking layout for emails that visitors receive. No header, colours or buttons,
// so Gmail files them under Primary rather than Promotions.
const SIGNATURE_HTML = 'Hanieh Khakbiz<br>Licensed Life Insurance Agent · BC and Ontario<br>Office (604) 363-3644 · Mobile (778) 997-0962<br><a href="https://haniehkhakbiz.ca" style="color:#1a56db">haniehkhakbiz.ca</a>';
const SIGNATURE_TEXT = 'Hanieh Khakbiz\nLicensed Life Insurance Agent · BC and Ontario\nOffice (604) 363-3644 · Mobile (778) 997-0962\nhaniehkhakbiz.ca';

function plainLayout(bodyHtml: string, unsubUrl?: string) {
  const unsub = unsubUrl
    ? `<p style="margin:28px 0 0;font-size:12px;color:#777">Don't want follow-up emails? <a href="${unsubUrl}" style="color:#777">Unsubscribe</a>.</p>`
    : '';
  return `<!doctype html><html lang="en"><body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#222">
<div style="max-width:600px">${bodyHtml}<p style="margin:20px 0 0">${SIGNATURE_HTML}</p>${unsub}</div></body></html>`;
}

const link = (href: string, label: string) => `<a href="${href}" style="color:#1a56db">${label}</a>`;

const button = (href: string, label: string) =>
  `<p style="margin:24px 0"><a href="${href}" style="display:inline-block;background:#13233D;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:4px">${label}</a></p>`;

const p = (s: string) => `<p style="margin:0 0 14px">${s}</p>`;

function first(name: string | null | undefined) {
  return esc((name || '').trim().split(/\s+/)[0] || '');
}

export function fmtTime(env: Env, iso: string, lang: Lang) {
  const d = new Date(iso);
  if (lang === 'fa') {
    return new Intl.DateTimeFormat('fa-u-ca-gregory', {
      timeZone: env.TIMEZONE, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
    }).format(d) + ' (به وقت ونکوور)';
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: env.TIMEZONE, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'shortGeneric',
  }).format(d);
}

// ───────────────────────── Lead emails ─────────────────────────

interface LeadLike { name: string | null; email: string; lang: string }

/** Instant thank-you after the contact form (step 1). */
export function thankYou(env: Env, lead: LeadLike, unsubUrl: string): Mail {
  const fa = lead.lang === 'fa';
  const n = first(lead.name);
  const book = env.CALENDLY_URL || `${env.SITE_URL}/#contact`;
  if (fa) {
    const body = p(`${n ? n + ' عزیز،' : 'سلام،'}`) +
      p('از پیام شما سپاسگزارم. پیامتان به دستم رسید و ظرف یک روز کاری با شما تماس می‌گیرم.') +
      p('اگر مایلید زودتر صحبت کنیم، می‌توانید همین حالا یک تماس رایگان ۳۰ دقیقه‌ای رزرو کنید:') +
      button(book, 'رزرو تماس رایگان') +
      p('با احترام،<br>هانیه خاکبیز');
    return { to: lead.email, subject: 'پیام شما دریافت شد', html: layout(env, 'fa', body, unsubUrl), unsubUrl,
      text: `${n ? n + ' عزیز،' : 'سلام،'}\n\nاز پیام شما سپاسگزارم. ظرف یک روز کاری با شما تماس می‌گیرم.\n\nرزرو تماس رایگان: ${book}\n\nهانیه خاکبیز\n\nلغو اشتراک: ${unsubUrl}` };
  }
  const body = p(`Hi${n ? ' ' + n : ''},`) +
    p("Thank you for getting in touch. I've received your message and will get back to you within one business day.") +
    p(`If you'd like to talk sooner, you can ${link(book, 'pick a time for a free 30-minute call')}, or just reply to this email.`) +
    p('Talk soon,');
  return { to: lead.email, subject: 'Thanks for your message', html: plainLayout(body, unsubUrl), unsubUrl,
    text: `Hi${n ? ' ' + n : ''},\n\nThank you for getting in touch. I've received your message and will get back to you within one business day.\n\nIf you'd like to talk sooner, you can pick a time for a free 30-minute call here: ${book}\nOr just reply to this email.\n\nTalk soon,\n\n${SIGNATURE_TEXT}\n\nUnsubscribe from follow-ups: ${unsubUrl}` };
}

/** Day 2 and day 7 follow-ups (only if they haven't booked or been contacted). */
export function followUp(env: Env, lead: LeadLike, step: 2 | 3, unsubUrl: string): Mail {
  const fa = lead.lang === 'fa';
  const n = first(lead.name);
  const book = env.CALENDLY_URL || `${env.SITE_URL}/#contact`;
  if (fa) {
    const lines = step === 2
      ? ['خواستم مطمئن شوم پیام من به دستتان رسیده است. اگر سؤالی درباره بیمه یا برنامه‌ریزی بازنشستگی دارید، خوشحال می‌شوم در یک تماس کوتاه و رایگان پاسخ بدهم.']
      : ['این آخرین پیگیری من است. هر زمان که آماده بودید، می‌توانید یک تماس رایگان رزرو کنید یا به همین ایمیل پاسخ دهید.'];
    const body = p(`${n ? n + ' عزیز،' : 'سلام،'}`) + lines.map(p).join('') + button(book, 'رزرو تماس رایگان') + p('با احترام،<br>هانیه خاکبیز');
    return { to: lead.email, subject: step === 2 ? 'هنوز سؤالی دارید؟' : 'هر زمان آماده بودید', html: layout(env, 'fa', body, unsubUrl), unsubUrl,
      text: `${n ? n + ' عزیز،' : 'سلام،'}\n\n${lines.join('\n')}\n\nرزرو تماس رایگان: ${book}\n\nهانیه خاکبیز\n\nلغو اشتراک: ${unsubUrl}` };
  }
  const line = step === 2
    ? "I wanted to make sure my reply reached you. If you have questions about insurance or planning for retirement, I'm happy to answer them on a short, free call. No obligation."
    : "This is my last follow-up, so I don't fill your inbox. Whenever you're ready, just reply to this email or pick a time for a call.";
  const ask = step === 2
    ? `You can ${link(book, 'pick a time that suits you')}, or simply reply here.`
    : `Here's the ${link(book, 'link to book a call')} if it helps.`;
  const body = p(`Hi${n ? ' ' + n : ''},`) + p(line) + p(ask) + p('Best,');
  return { to: lead.email, subject: step === 2 ? 'Any questions I can help with?' : "Here whenever you're ready", html: plainLayout(body, unsubUrl), unsubUrl,
    text: `Hi${n ? ' ' + n : ''},\n\n${line}\n\nBook a call: ${book}\nOr simply reply to this email.\n\nBest,\n\n${SIGNATURE_TEXT}\n\nUnsubscribe from follow-ups: ${unsubUrl}` };
}

// ───────────────────────── Booking emails ─────────────────────────

interface BookingLike { start_time: string; location: string | null; cancel_url: string | null; reschedule_url: string | null }

export function meetingReminder(env: Env, lead: LeadLike, b: BookingLike, kind: '24h' | '2h'): Mail {
  const fa = lead.lang === 'fa';
  const n = first(lead.name);
  const when = esc(fmtTime(env, b.start_time, fa ? 'fa' : 'en'));
  const where = b.location ? esc(b.location) : '';
  const links = (b.reschedule_url || b.cancel_url)
    ? (fa
      ? p(`نیاز به تغییر دارید؟ ${b.reschedule_url ? `<a href="${esc(b.reschedule_url)}">تغییر زمان</a>` : ''}${b.reschedule_url && b.cancel_url ? ' · ' : ''}${b.cancel_url ? `<a href="${esc(b.cancel_url)}">لغو</a>` : ''}`)
      : p(`Need to change it? ${b.reschedule_url ? `<a href="${esc(b.reschedule_url)}">Reschedule</a>` : ''}${b.reschedule_url && b.cancel_url ? ' · ' : ''}${b.cancel_url ? `<a href="${esc(b.cancel_url)}">Cancel</a>` : ''}`))
    : '';
  if (fa) {
    const intro = kind === '24h' ? 'یادآوری می‌کنم که فردا با هم قرار داریم:' : 'تا چند ساعت دیگر با هم صحبت می‌کنیم:';
    const body = p(`${n ? n + ' عزیز،' : 'سلام،'}`) + p(intro) +
      p(`<strong>${when}</strong>${where ? '<br>' + where : ''}`) + links + p('منتظر صحبت با شما هستم.<br>هانیه خاکبیز');
    return { to: lead.email, subject: kind === '24h' ? 'یادآوری: تماس ما فردا' : 'یادآوری: تماس ما امروز', html: layout(env, 'fa', body),
      text: `${intro}\n${fmtTime(env, b.start_time, 'fa')}\n${b.location || ''}\n${b.reschedule_url ? 'تغییر زمان: ' + b.reschedule_url : ''}\n\nهانیه خاکبیز` };
  }
  const intro = kind === '24h' ? "A quick reminder that we're talking tomorrow:" : "Looking forward to our call in a couple of hours:";
  const body = p(`Hi${n ? ' ' + n : ''},`) + p(intro) +
    p(`<strong>${when}</strong>${where ? '<br>' + where : ''}`) + links + p('Talk soon,');
  return { to: lead.email, subject: kind === '24h' ? 'Reminder: our call tomorrow' : 'Reminder: our call today', html: plainLayout(body),
    text: `Hi${n ? ' ' + n : ''},\n\n${intro}\n${fmtTime(env, b.start_time, 'en')}\n${b.location || ''}\n${b.reschedule_url ? 'Reschedule: ' + b.reschedule_url : ''}\n\nTalk soon,\n\n${SIGNATURE_TEXT}` };
}

// ───────────────────────── Alerts to Hanieh ─────────────────────────

const TOPIC_NAMES: Record<string, string> = { life: 'Life insurance', living: 'Critical illness or disability', retirement: 'Investments and retirement planning', resp: 'Post-secondary funding (RESP)', disability: 'Disability insurance', other: 'Something else' };

const twoButtons = (a: [string, string], b: [string, string]) =>
  `<p style="margin:24px 0"><a href="${a[0]}" style="display:inline-block;background:#B9975B;color:#13233D;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:4px;margin:0 8px 8px 0">${a[1]}</a><a href="${b[0]}" style="display:inline-block;background:#13233D;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:4px;margin:0 0 8px">${b[1]}</a></p>`;

export function alertNewEnquiry(env: Env, lead: { id: number; name: string | null; email: string; phone: string | null; lang: string; topic: string | null }, message: string, isNew: boolean, markUrl: string): Mail {
  const topic = TOPIC_NAMES[lead.topic || ''] || lead.topic || '—';
  const rows = [
    ['Name', lead.name], ['Email', lead.email], ['Phone', lead.phone || '—'],
    ['Topic', topic], ['Language', lead.lang === 'fa' ? 'Farsi' : 'English'],
  ].map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6B7482">${k}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join('');
  const body = p(`<strong>${isNew ? 'New lead' : 'New message from an existing lead'}</strong> from the website contact form.`) +
    `<table role="presentation" style="margin:0 0 16px;font-size:15px">${rows}</table>` +
    (message ? p(`<strong>Message</strong><br>${esc(message).replace(/\n/g, '<br>')}`) : '') +
    twoButtons([markUrl, '✓ Mark as contacted'], [`${env.SITE_URL}/admin/lead/${lead.id}`, 'Open in dashboard']) +
    p('<span style="color:#6B7482;font-size:13px">They received an automatic thank-you email. After you call or email them, click <strong>Mark as contacted</strong> so they don\'t get the automatic follow-ups (day 2 and day 7). Follow-ups also stop if they book a call or reply by email.</span>');
  return { to: emailList(env.NOTIFY_EMAIL), subject: `New enquiry: ${lead.name || lead.email} (${topic})`, html: layout(env, 'en', body),
    text: `New enquiry\n${lead.name}\n${lead.email}\n${lead.phone || ''}\n${topic}\n\n${message}\n\nAfter you contact them, mark as contacted: ${markUrl}\nDashboard: ${env.SITE_URL}/admin/lead/${lead.id}` };
}

export function alertBooking(env: Env, lead: { id: number; name: string | null; email: string }, b: BookingLike & { event_name: string | null }, canceled = false): Mail {
  const when = fmtTime(env, b.start_time, 'en');
  const title = canceled ? 'Booking canceled' : 'New booking';
  const body = p(`<strong>${title}</strong>: ${esc(lead.name || lead.email)}`) +
    p(`${esc(b.event_name || 'Call')}<br>${esc(when)}${b.location ? '<br>' + esc(b.location) : ''}`) +
    button(`${env.SITE_URL}/admin/lead/${lead.id}`, 'Open in leads dashboard');
  return { to: emailList(env.NOTIFY_EMAIL), subject: `${title}: ${lead.name || lead.email}, ${when}`, html: layout(env, 'en', body),
    text: `${title}\n${lead.name} <${lead.email}>\n${when}\n${env.SITE_URL}/admin/lead/${lead.id}` };
}

/** Morning list of leads still waiting for Hanieh. */
export function dailyDigest(env: Env, items: { lead: { id: number; name: string | null; email: string; phone: string | null; topic: string | null; lang: string; created_at: string; replied_at?: string | null; followup_step: number }; markUrl: string }[]): Mail {
  const ago = (iso: string) => {
    const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
  };
  const rows = items.map(({ lead: l, markUrl }) => `<tr>
<td style="padding:12px 0;border-bottom:1px solid #E6E1D8;vertical-align:top">
<strong>${esc(l.name || l.email)}</strong>${l.lang === 'fa' ? ' · Farsi' : ''}<br>
<span style="color:#6B7482;font-size:14px">${esc(TOPIC_NAMES[l.topic || ''] || 'General')} · asked ${ago(l.created_at)}${l.replied_at ? ' · <strong style="color:#2F5D62">replied by email</strong>' : ''}</span><br>
<span style="font-size:14px"><a href="mailto:${esc(l.email)}">${esc(l.email)}</a>${l.phone ? ` · <a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>` : ''}</span></td>
<td style="padding:12px 0 12px 12px;border-bottom:1px solid #E6E1D8;vertical-align:top;text-align:right;white-space:nowrap">
<a href="${markUrl}" style="display:inline-block;background:#B9975B;color:#13233D;text-decoration:none;font-weight:bold;font-size:14px;padding:9px 14px;border-radius:4px">Mark contacted</a></td></tr>`).join('');
  const n = items.length;
  const body = p(`Good morning! <strong>${n} ${n === 1 ? 'person is' : 'people are'} waiting to hear from you.</strong>`) +
    `<table role="presentation" width="100%" style="font-size:15px;margin:0 0 8px">${rows}</table>` +
    button(`${env.SITE_URL}/admin?status=new`, 'Open leads dashboard') +
    p('<span style="color:#6B7482;font-size:13px">Click <strong>Mark contacted</strong> after you call or email someone, so they stop getting automatic follow-ups.</span>');
  return { to: emailList(env.NOTIFY_EMAIL), subject: `${n} ${n === 1 ? 'lead is' : 'leads are'} waiting for a reply`, html: layout(env, 'en', body),
    text: `${n} waiting:\n` + items.map(({ lead: l, markUrl }) => `- ${l.name || l.email} (${l.email}${l.phone ? ', ' + l.phone : ''}) asked ${ago(l.created_at)}\n  Mark contacted: ${markUrl}`).join('\n') + `\n\n${env.SITE_URL}/admin?status=new` };
}
