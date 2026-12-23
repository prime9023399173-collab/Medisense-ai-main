import { Hono } from 'hono';
import { tenantManager } from '../db/tenant-manager.js';
import { generateId, generateOtpCode, hashToken, verifyPassword } from '../security/crypto.js';
import { signAuthToken } from '../security/jwt.js';
import { getRoleDashboardPath, ROLE_PERMISSION_MAP } from '../security/rbac.js';
import { requireAuth, type AppVariables } from '../security/middleware.js';
import { recordAudit } from '../services/audit.service.js';
import { env } from '../config/env.js';

export const authRoutes = new Hono<{ Variables: AppVariables }>();

// Public hospital list for login screen branding (NO sensitive DB credentials exposed!)
authRoutes.get('/hospitals', async (c) => {
  const reg = await tenantManager.getRegistryDb();
  const res = await reg.query(
    `SELECT id, code, name, city, state, hms_mode, status, is_demo
     FROM hospitals WHERE status = 'active' ORDER BY name ASC`
  );
  return c.json({ hospitals: res.rows });
});

// Common Login endpoint — resolves hospital DB strictly server-side from user_directory + credentials
authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const deviceName = String(body.deviceName || 'Web Browser').slice(0, 120);
  const deviceType = String(body.deviceType || 'web').slice(0, 32);
  // Optional hint only if same email exists at multiple hospitals — never blindly trusted without directory match
  const hospitalHint = body.hospitalCode ? String(body.hospitalCode).trim().toUpperCase() : null;

  if (!email || !password) {
    return c.json({ error: 'Email and password are required' }, 400);
  }

  const reg = await tenantManager.getRegistryDb();
  const dirRes = await reg.query<{
    hospital_id: string;
    user_id_in_tenant: string;
    role: string;
    code: string;
    name: string;
    status: string;
    h_status: string;
  }>(
    `SELECT d.hospital_id, d.user_id_in_tenant, d.role, d.status, h.code, h.name, h.status AS h_status
     FROM user_directory d
     JOIN hospitals h ON h.id = d.hospital_id
     WHERE LOWER(d.email) = $1 ${hospitalHint ? 'AND UPPER(h.code) = $2' : ''}
     ORDER BY h.created_at ASC`,
    hospitalHint ? [email, hospitalHint] : [email]
  );

  if (dirRes.rows.length === 0) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  if (dirRes.rows.length > 1 && !hospitalHint) {
    return c.json(
      {
        error: 'Multiple hospitals found for this email. Please select your hospital code.',
        requiresHospitalCode: true,
        hospitals: dirRes.rows.map((r) => ({ code: r.code, name: r.name })),
      },
      409
    );
  }

  const match = dirRes.rows[0];
  if (match.status !== 'active' || match.h_status !== 'active') {
    return c.json({ error: 'Account or hospital tenant is inactive' }, 403);
  }

  const db = await tenantManager.getHospitalDb(match.hospital_id);
  const userRes = await db.query<{
    id: string;
    email: string;
    phone: string | null;
    full_name: string;
    role: string;
    password_hash: string;
    status: string;
    department_id: string | null;
  }>(
    `SELECT id, email, phone, full_name, role, password_hash, status, department_id
     FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [match.user_id_in_tenant]
  );

  const user = userRes.rows[0];
  if (!user || user.status !== 'active' || !verifyPassword(password, user.password_hash)) {
    await recordAudit(db, {
      hospitalId: match.hospital_id,
      actorUserId: user?.id || null,
      action: 'auth.login_failed',
      resourceType: 'session',
      outcome: 'failure',
      ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local',
      metadata: { email },
    });
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  const deviceId = generateId('dev');
  const sessionId = generateId('ses');
  const jti = generateId('jti');
  const expiresAt = new Date(Date.now() + env.jwtExpiresInSeconds * 1000).toISOString();
  const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const ua = (c.req.header('user-agent') || '').slice(0, 200);

  await db.query(
    `INSERT INTO devices (id, user_id, device_name, device_type, fingerprint, status)
     VALUES ($1,$2,$3,$4,$5,'active')`,
    [deviceId, user.id, deviceName, deviceType, hashToken(`${user.id}:${deviceName}:${ua}`).slice(0, 32)]
  );

  await db.query(
    `INSERT INTO sessions (id, user_id, device_id, hospital_id, token_jti, ip_address, user_agent, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [sessionId, user.id, deviceId, match.hospital_id, jti, ip, ua, expiresAt]
  );

  await db.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);

  const token = await signAuthToken({
    sub: user.id,
    hospitalId: match.hospital_id,
    role: user.role,
    sessionId,
    jti,
    email: user.email,
    fullName: user.full_name,
  });

  await recordAudit(db, {
    hospitalId: match.hospital_id,
    actorUserId: user.id,
    actorRole: user.role,
    action: 'auth.login_success',
    resourceType: 'session',
    resourceId: sessionId,
    ipAddress: ip,
    metadata: { deviceType },
  });

  const hospital = await tenantManager.getHospitalRecord(match.hospital_id);
  return c.json({
    token,
    redirectTo: getRoleDashboardPath(user.role),
    expiresAt,
    user: {
      id: user.id,
      email: user.email,
      phone: user.phone,
      fullName: user.full_name,
      role: user.role,
      departmentId: user.department_id,
      permissions: ROLE_PERMISSION_MAP[user.role as keyof typeof ROLE_PERMISSION_MAP] || [],
    },
    hospital: hospital
      ? {
          id: hospital.id,
          code: hospital.code,
          name: hospital.name,
          city: hospital.city,
          hmsMode: hospital.hms_mode,
          isDemo: hospital.is_demo,
        }
      : null,
    sessionId,
    deviceId,
  });
});

// OTP Request structure (mobile-number verification; returns demoOtp ONLY in DEMO_MODE)
authRoutes.post('/otp/request', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const phone = String(body.phone || '').trim();
  if (!phone || phone.length < 8) {
    return c.json({ error: 'Valid mobile number is required' }, 400);
  }

  const reg = await tenantManager.getRegistryDb();
  const dirRes = await reg.query<{ hospital_id: string; user_id_in_tenant: string }>(
    'SELECT hospital_id, user_id_in_tenant FROM user_directory WHERE phone = $1 AND status = $2 LIMIT 1',
    [phone, 'active']
  );

  // Generic response prevents account enumeration when not found
  if (!dirRes.rows[0]) {
    return c.json({ sent: true, message: 'If this mobile number is registered, a verification OTP has been generated.' });
  }

  const db = await tenantManager.getHospitalDb(dirRes.rows[0].hospital_id);
  const otp = generateOtpCode();
  const id = generateId('otp');
  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();

  await db.query(
    `INSERT INTO otp_challenges (id, phone, otp_hash, purpose, attempts, max_attempts, expires_at)
     VALUES ($1,$2,$3,'login',0,5,$4)`,
    [id, phone, hashToken(otp), expiresAt]
  );

  return c.json({
    sent: true,
    challengeId: id,
    expiresAt,
    message: env.demoMode
      ? 'DEMO MODE: SMS gateway not connected. Use the demoOtp returned below.'
      : 'Verification OTP sent to your registered mobile number.',
    ...(env.demoMode ? { demoOtp: otp } : {}),
  });
});

authRoutes.post('/otp/verify', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const phone = String(body.phone || '').trim();
  const otp = String(body.otp || '').trim();
  const deviceName = String(body.deviceName || 'Mobile PWA').slice(0, 120);

  if (!phone || !otp) {
    return c.json({ error: 'Phone and OTP are required' }, 400);
  }

  const reg = await tenantManager.getRegistryDb();
  const dirRes = await reg.query<{ hospital_id: string; user_id_in_tenant: string }>(
    'SELECT hospital_id, user_id_in_tenant FROM user_directory WHERE phone = $1 AND status = $2 LIMIT 1',
    [phone, 'active']
  );
  if (!dirRes.rows[0]) {
    return c.json({ error: 'Invalid OTP or phone number' }, 401);
  }

  const hospitalId = dirRes.rows[0].hospital_id;
  const db = await tenantManager.getHospitalDb(hospitalId);
  const chRes = await db.query<{
    id: string;
    otp_hash: string;
    attempts: number;
    max_attempts: number;
    expires_at: string;
    verified_at: string | null;
  }>(
    `SELECT * FROM otp_challenges WHERE phone = $1 AND verified_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    [phone]
  );
  const ch = chRes.rows[0];
  if (!ch || new Date(ch.expires_at).getTime() <= Date.now() || ch.attempts >= ch.max_attempts) {
    return c.json({ error: 'OTP expired or too many attempts' }, 401);
  }

  if (ch.otp_hash !== hashToken(otp)) {
    await db.query('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = $1', [ch.id]);
    return c.json({ error: 'Incorrect OTP code' }, 401);
  }

  await db.query('UPDATE otp_challenges SET verified_at = NOW() WHERE id = $1', [ch.id]);

  const userRes = await db.query<{
    id: string;
    email: string;
    phone: string | null;
    full_name: string;
    role: string;
    department_id: string | null;
  }>('SELECT id, email, phone, full_name, role, department_id FROM users WHERE id = $1 AND status = $2', [
    dirRes.rows[0].user_id_in_tenant,
    'active',
  ]);
  const user = userRes.rows[0];
  if (!user) return c.json({ error: 'Account unavailable' }, 401);

  const deviceId = generateId('dev');
  const sessionId = generateId('ses');
  const jti = generateId('jti');
  const expiresAt = new Date(Date.now() + env.jwtExpiresInSeconds * 1000).toISOString();

  await db.query(
    `INSERT INTO devices (id, user_id, device_name, device_type, status) VALUES ($1,$2,$3,'mobile_pwa','active')`,
    [deviceId, user.id, deviceName]
  );
  await db.query(
    `INSERT INTO sessions (id, user_id, device_id, hospital_id, token_jti, ip_address, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [sessionId, user.id, deviceId, hospitalId, jti, c.req.header('x-forwarded-for') || 'local', expiresAt]
  );

  const token = await signAuthToken({
    sub: user.id,
    hospitalId,
    role: user.role,
    sessionId,
    jti,
    email: user.email,
    fullName: user.full_name,
  });

  const hospital = await tenantManager.getHospitalRecord(hospitalId);
  return c.json({
    token,
    redirectTo: getRoleDashboardPath(user.role),
    expiresAt,
    user: {
      id: user.id,
      email: user.email,
      phone: user.phone,
      fullName: user.full_name,
      role: user.role,
      permissions: ROLE_PERMISSION_MAP[user.role as keyof typeof ROLE_PERMISSION_MAP] || [],
    },
    hospital: hospital ? { id: hospital.id, code: hospital.code, name: hospital.name, city: hospital.city, hmsMode: hospital.hms_mode, isDemo: hospital.is_demo } : null,
    sessionId,
    deviceId,
  });
});

// Authenticated session endpoints
authRoutes.get('/me', requireAuth, async (c) => {
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  return c.json({
    user: {
      id: auth.userId,
      email: auth.email,
      fullName: auth.fullName,
      role: auth.role,
      permissions: ROLE_PERMISSION_MAP[auth.role] || [],
    },
    hospital: {
      id: hospital.id,
      code: hospital.code,
      name: hospital.name,
      city: hospital.city,
      hmsMode: hospital.hms_mode,
      isDemo: hospital.is_demo,
    },
    redirectTo: getRoleDashboardPath(auth.role),
    sessionId: auth.sessionId,
  });
});

authRoutes.post('/logout', requireAuth, async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  await db.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2', [auth.sessionId, auth.userId]);
  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'auth.logout',
    resourceType: 'session',
    resourceId: auth.sessionId,
  });
  return c.json({ success: true });
});

authRoutes.get('/sessions', requireAuth, async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const res = await db.query(
    `SELECT s.id, s.device_id, d.device_name, d.device_type, s.ip_address, s.created_at, s.expires_at, s.revoked_at
     FROM sessions s
     LEFT JOIN devices d ON d.id = s.device_id
     WHERE s.user_id = $1
     ORDER BY s.created_at DESC
     LIMIT 30`,
    [auth.userId]
  );
  return c.json({ sessions: res.rows, currentSessionId: auth.sessionId });
});

authRoutes.post('/sessions/:sessionId/revoke', requireAuth, async (c) => {
  const auth = c.get('auth');
  const db = c.get('db');
  const sessionId = c.req.param('sessionId');
  const sessRes = await db.query('SELECT id, user_id, device_id FROM sessions WHERE id = $1', [sessionId]);
  const sess = sessRes.rows[0];
  if (!sess || (sess.user_id !== auth.userId && auth.role !== 'admin')) {
    return c.json({ error: 'Session not found or forbidden' }, 404);
  }
  await db.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1', [sessionId]);
  if (sess.device_id) {
    await db.query(`UPDATE devices SET status = 'revoked' WHERE id = $1`, [sess.device_id]);
  }
  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'auth.session_revoked',
    resourceType: 'session',
    resourceId: sessionId,
  });
  return c.json({ success: true, revokedSessionId: sessionId });
});
