import type { Env } from './env';
import { json, html } from './util';
import { handleContact, handleUnsubscribe, runFollowUps } from './leads';
import { handleBookingPing, syncCalendly, runReminders } from './calendly';
import { handleChat } from './chat';
import { handleAdmin } from './admin';
import { accessUser } from './access';
import { handleMarkContacted, handleInboundEmail, runDailyDigest } from './tracking';
import { handleChatLead, handleLiveStatus, handleLiveStart, handleLiveSend, handleLivePoll, handleLiveEnd } from './live';
import { handleTelegramWebhook } from './telegram';

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;
    try {
      if (pathname.startsWith('/api/')) {
        if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
        if (pathname === '/api/contact') return await handleContact(req, env, ctx);
        if (pathname === '/api/booking') return await handleBookingPing(req, env, ctx);
        if (pathname === '/api/chat') return await handleChat(req, env);
        if (pathname === '/api/chat/lead') return await handleChatLead(req, env, ctx);
        if (pathname === '/api/live/status') return await handleLiveStatus(env);
        if (pathname === '/api/live/start') return await handleLiveStart(req, env, ctx);
        if (pathname === '/api/live/send') return await handleLiveSend(req, env);
        if (pathname === '/api/live/poll') return await handleLivePoll(req, env);
        if (pathname === '/api/live/end') return await handleLiveEnd(req, env);
        if (pathname === '/api/telegram') return await handleTelegramWebhook(req, env);
        return json({ error: 'Not found' }, 404);
      }
      if (pathname.startsWith('/m/')) {
        return await handleMarkContacted(req, env, pathname.slice(3).replace(/\/$/, '').split('/'));
      }
      if (pathname.startsWith('/u/')) {
        return await handleUnsubscribe(req, env, pathname.slice(3).replace(/\/$/, ''));
      }
      if (pathname === '/admin' || pathname.startsWith('/admin/')) {
        const user = await accessUser(req, env);
        if (!user) return html('<h1>Not authorised</h1><p>Please sign in through Cloudflare Access.</p>', 403);
        return await handleAdmin(req, env, user);
      }
    } catch (e) {
      console.error(e);
      return pathname.startsWith('/api/') ? json({ error: 'Something went wrong. Please try again.' }, 500) : html('Something went wrong.', 500);
    }
    // Everything else is the static website.
    return env.ASSETS.fetch(req);
  },

  // Runs every hour (see "triggers" in wrangler.jsonc).
  async scheduled(_ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      try { await syncCalendly(env); } catch (e) { console.error('calendly sync', e); }
      try { await runReminders(env); } catch (e) { console.error('reminders', e); }
      try { await runFollowUps(env); } catch (e) { console.error('follow-ups', e); }
      try { await runDailyDigest(env); } catch (e) { console.error('digest', e); }
    })());
  },

  // Every email sent to contact@ (Email Routing rule → "Send to a Worker").
  async email(message: ForwardableEmailMessage, env: Env) {
    await handleInboundEmail(message, env);
  },
} satisfies ExportedHandler<Env>;
