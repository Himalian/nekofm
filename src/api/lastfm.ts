import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  buildLastFmAuthUrl,
  clearLastFmSession,
  exchangeLastFmSession,
  getLastFmCredentials,
  getLastFmSession,
} from '../services/lastfm';

const OAUTH_STATE_COOKIE = 'nekofm_lastfm_oauth_state';
const OAUTH_STATE_MAX_AGE_SECONDS = 600;

const lastfmRouter = new Hono<{ Bindings: CloudflareBindings }>();

/**
 * Resolves the public origin behind reverse proxies or Cloudflare Tunnel.
 * Prefers explicit PUBLIC_ORIGIN, then X-Forwarded-Proto/Host (or CF-Visitor), then request URL.
 */
function resolvePublicOrigin(c: Context<{ Bindings: CloudflareBindings }>): URL {
  const envRecord = c.env as unknown as Record<string, unknown> | undefined;
  const configuredOrigin =
    typeof envRecord?.PUBLIC_ORIGIN === 'string' ? envRecord.PUBLIC_ORIGIN.trim() : '';

  if (configuredOrigin) {
    try {
      return new URL(configuredOrigin);
    } catch {
      // Fall through to header/request inspection on malformed PUBLIC_ORIGIN
    }
  }

  const requestUrl = new URL(c.req.url);
  let proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();

  if (!proto) {
    const cfVisitor = c.req.header('cf-visitor');
    if (cfVisitor) {
      try {
        const parsed = JSON.parse(cfVisitor) as { scheme?: string };
        if (parsed.scheme === 'https' || parsed.scheme === 'http') {
          proto = parsed.scheme;
        }
      } catch {
        // Ignore malformed CF-Visitor header
      }
    }
  }

  const forwardedHost =
    c.req.header('x-forwarded-host')?.split(',')[0]?.trim() || c.req.header('host')?.trim();
  const effectiveProto = proto === 'https' || proto === 'http' ? `${proto}:` : requestUrl.protocol;
  const effectiveHost = forwardedHost || requestUrl.host;

  return new URL(`${effectiveProto}//${effectiveHost}`);
}

/**
 * GET /api/lastfm/status
 * Returns Last.fm configuration and account link status without exposing secrets or session keys.
 */
lastfmRouter.get('/status', async (c) => {
  const credentials = getLastFmCredentials(c.env);
  const session = await getLastFmSession(c.env);

  return c.json({
    configured: credentials !== null,
    connected: session !== null,
    ...(session
      ? {
          username: session.username,
          connectedAt: session.connectedAt,
        }
      : {}),
    ...(session?.invalid ? { invalid: true } : {}),
  });
});

/**
 * GET /api/lastfm/auth-url
 * Generates a Last.fm Web Auth URL and sets a short-lived anti-CSRF cookie for callback verification.
 */
lastfmRouter.get('/auth-url', (c) => {
  const credentials = getLastFmCredentials(c.env);
  if (!credentials) {
    return c.json({ error: 'Last.fm API credentials are not configured' }, 503);
  }

  const publicOrigin = resolvePublicOrigin(c);
  const callbackUrl = `${publicOrigin.origin}/api/lastfm/callback`;

  setCookie(c, OAUTH_STATE_COOKIE, crypto.randomUUID(), {
    httpOnly: true,
    sameSite: 'Lax',
    secure: publicOrigin.protocol === 'https:',
    path: '/api/lastfm',
    maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
  });

  const authUrl = buildLastFmAuthUrl(credentials.apiKey, callbackUrl);
  return c.json({ authUrl });
});

/**
 * GET /api/lastfm/callback
 * Exchanges the temporary Last.fm auth token for a persistent session key and redirects to Settings.
 */
lastfmRouter.get('/callback', async (c) => {
  const token = c.req.query('token')?.trim();
  const oauthState = getCookie(c, OAUTH_STATE_COOKIE);

  deleteCookie(c, OAUTH_STATE_COOKIE, { path: '/api/lastfm' });

  if (!token || !oauthState) {
    console.warn('[lastfm:callback] invalid callback', {
      hasToken: Boolean(token),
      hasStateCookie: Boolean(oauthState),
    });
    return c.redirect('/?tab=settings&lastfm=error&reason=invalid_callback', 302);
  }

  try {
    await exchangeLastFmSession(c.env, token);
    return c.redirect('/?tab=settings&lastfm=connected', 302);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.warn('[lastfm:callback] session exchange failed', { message });
    return c.redirect('/?tab=settings&lastfm=error&reason=auth_failed', 302);
  }
});

/**
 * DELETE /api/lastfm/session
 * Disconnects the linked Last.fm account by deleting the stored session.
 */
lastfmRouter.delete('/session', async (c) => {
  await clearLastFmSession(c.env);
  return c.json({ success: true });
});

export default lastfmRouter;
