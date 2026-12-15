import { Hono } from 'hono';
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

  const requestUrl = new URL(c.req.url);
  const callbackUrl = `${requestUrl.origin}/api/lastfm/callback`;

  setCookie(c, OAUTH_STATE_COOKIE, crypto.randomUUID(), {
    httpOnly: true,
    sameSite: 'Lax',
    secure: requestUrl.protocol === 'https:',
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
