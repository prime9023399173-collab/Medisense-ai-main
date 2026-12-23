import type { Context, MiddlewareHandler } from 'hono';
import { env } from '../config/env.js';
import { tenantManager, type DbClient, type HospitalRecord } from '../db/tenant-manager.js';
import { verifyAuthToken } from './jwt.js';
import { hasPermission, type Role } from './rbac.js';

export interface AuthContext {
  userId: string;
  hospitalId: string;
  role: Role;
  email: string;
  fullName: string;
  sessionId: string;
  jti: string;
  ipAddress: string;
}

export type AppVariables = {
  auth: AuthContext;
  hospital: HospitalRecord;
  db: DbClient;
  requestId: string;
};

// Simple sliding-window in-memory rate limiter (replace with Redis in multi-instance prod)
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimiter(max = env.rateLimitMax, windowMs = env.rateLimitWindowMs): MiddlewareHandler {
  return async (c, next) => {
    const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
    const key = `${ip}:${c.req.path.startsWith('/api/auth') ? 'auth' : 'api'}`;
    const limit = c.req.path.startsWith('/api/auth') ? Math.min(max, 60) : max;
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
    } else {
      bucket.count += 1;
      if (bucket.count > limit) {
        return c.json({ error: 'Too many requests. Please slow down.' }, 429);
      }
    }
    await next();
  };
}

export function extractBearerToken(c: Context): string | null {
  const header = c.req.header('authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  // Support SSE token query parameter only for EventSource stream endpoint
  if (c.req.path === '/api/notifications/stream') {
    return c.req.query('token') || null;
  }
  return null;
}

/**
 * Authoritative authentication & strict server-side hospital tenant resolution.
 * IMPORTANT: NEVER trusts any hospital_id header/body/query from the client for DB routing.
 * The hospital DB is selected EXCLUSIVELY from the cryptographically verified JWT + active session row inside that DB.
 */
export const requireAuth: MiddlewareHandler<{ Variables: AppVariables }> = async (c, next) => {
  const token = extractBearerToken(c);
  if (!token) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  let claims;
  try {
    claims = await verifyAuthToken(token);
  } catch {
    return c.json({ error: 'Invalid or expired session token' }, 401);
  }

  // Explicitly detect if client attempts to spoof a different hospital via header
  const claimedHeaderHospital = c.req.header('x-hospital-id');
  if (claimedHeaderHospital && claimedHeaderHospital !== claims.hospitalId) {
    return c.json({ error: 'Cross-hospital access denied' }, 403);
  }

  const hospital = await tenantManager.getHospitalRecord(claims.hospitalId);
  if (!hospital || hospital.status === 'offboarded' || hospital.status === 'suspended') {
    return c.json({ error: 'Hospital tenant unavailable' }, 403);
  }

  const db = await tenantManager.getHospitalDb(claims.hospitalId);

  // Validate session is active and NOT revoked inside the hospital's own DB
  const sessRes = await db.query<{
    id: string;
    user_id: string;
    revoked_at: string | null;
    expires_at: string;
    device_id: string | null;
  }>(
    'SELECT id, user_id, revoked_at, expires_at, device_id FROM sessions WHERE id = $1 AND token_jti = $2',
    [claims.sessionId, claims.jti]
  );

  const sess = sessRes.rows[0];
  if (!sess || sess.user_id !== claims.sub || sess.revoked_at) {
    return c.json({ error: 'Session revoked or invalid' }, 401);
  }
  if (new Date(sess.expires_at).getTime() <= Date.now()) {
    return c.json({ error: 'Session expired' }, 401);
  }

  const userRes = await db.query<{ id: string; role: string; email: string; full_name: string; status: string }>(
    'SELECT id, role, email, full_name, status FROM users WHERE id = $1 AND deleted_at IS NULL',
    [claims.sub]
  );
  const user = userRes.rows[0];
  if (!user || user.status !== 'active') {
    return c.json({ error: 'User account inactive' }, 401);
  }

  c.set('auth', {
    userId: user.id,
    hospitalId: hospital.id,
    role: user.role as Role,
    email: user.email,
    fullName: user.full_name,
    sessionId: sess.id,
    jti: claims.jti,
    ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local',
  });
  c.set('hospital', hospital);
  c.set('db', db);

  await next();
};

export function requireRoles(...allowedRoles: Role[]): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (c, next) => {
    const auth = c.get('auth');
    if (!auth || !allowedRoles.includes(auth.role)) {
      return c.json({ error: 'Forbidden: insufficient role privileges' }, 403);
    }
    await next();
  };
}

export function requirePermission(permission: string): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (c, next) => {
    const auth = c.get('auth');
    if (!auth || !hasPermission(auth.role, permission)) {
      return c.json({ error: `Forbidden: missing permission ${permission}` }, 403);
    }
    await next();
  };
}

export async function resolvePatientIdForUser(db: DbClient, userId: string): Promise<string | null> {
  const res = await db.query<{ id: string }>('SELECT id FROM patients WHERE user_id = $1 AND deleted_at IS NULL', [userId]);
  return res.rows[0]?.id || null;
}

export async function resolveDoctorIdForUser(db: DbClient, userId: string): Promise<string | null> {
  const res = await db.query<{ id: string }>('SELECT id FROM doctors WHERE user_id = $1', [userId]);
  return res.rows[0]?.id || null;
}
