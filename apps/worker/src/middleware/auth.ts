import type { MiddlewareHandler } from 'hono';
import type { Env } from '../types/env';

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Protects all /api/* routes using either:
 * 1. Authorization: Bearer <ADMIN_API_KEY> (constant-time compared)
 * 2. Cloudflare Zero Trust Access assertion header (when CF_ACCESS_AUD is configured)
 *
 * In local development (ENVIRONMENT === 'development') without ADMIN_API_KEY set,
 * requests are allowed with a warning header so local testing works smoothly.
 */
export const requireAuth: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  const adminKey = c.env.ADMIN_API_KEY;
  const cfAccessJwt = c.req.header('Cf-Access-Jwt-Assertion');

  // If Cloudflare Access is configured and header is present, accept (full JWKS verification in Phase 4)
  if (c.env.CF_ACCESS_AUD && cfAccessJwt && cfAccessJwt.split('.').length === 3) {
    await next();
    return undefined;
  }

  if (!adminKey) {
    if (c.env.ENVIRONMENT === 'development') {
      c.header('X-Orchesta-Auth-Warning', 'ADMIN_API_KEY not configured in dev mode');
      await next();
      return undefined;
    }
    return c.json(
      { error: 'Server authentication is not configured. Set ADMIN_API_KEY via wrangler secret put.' },
      503
    );
  }

  const authHeader = c.req.header('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token || !constantTimeEquals(token, adminKey)) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  await next();
  return undefined;
};
