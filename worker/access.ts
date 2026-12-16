import { type Env, isDev } from './env';

// Checks the login token Cloudflare Access adds to every request after
// Hanieh (or you) signs in. Without a valid token the dashboard stays locked.

let jwksCache: { at: number; keys: JsonWebKey[] } | null = null;

function b64urlToBytes(s: string) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function getKeys(team: string) {
  if (jwksCache && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const r = await fetch(`${team.replace(/\/$/, '')}/cdn-cgi/access/certs`);
  const data = await r.json<{ keys: JsonWebKey[] }>();
  jwksCache = { at: Date.now(), keys: data.keys };
  return data.keys;
}

/** Returns the signed-in email, or null if the request isn't authorised. */
export async function accessUser(req: Request, env: Env): Promise<string | null> {
  if (isDev(env)) return 'dev@localhost';
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null; // fail closed
  const token = req.headers.get('cf-access-jwt-assertion');
  if (!token) return null;
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
    const jwk = (await getKeys(env.ACCESS_TEAM_DOMAIN)).find((k) => (k as { kid?: string }).kid === header.kid);
    if (!jwk || header.alg !== 'RS256') return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(env.ACCESS_AUD)) return null;
    if (typeof payload.exp !== 'number' || payload.exp * 1000 < Date.now()) return null;
    if (payload.iss && payload.iss !== env.ACCESS_TEAM_DOMAIN.replace(/\/$/, '')) return null;
    return payload.email ?? 'signed-in';
  } catch {
    return null;
  }
}
