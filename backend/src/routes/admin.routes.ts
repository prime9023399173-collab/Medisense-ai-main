import { Hono } from 'hono';
import { requireAuth, requireRoles, type AppVariables } from '../security/middleware.js';
import { tenantManager } from '../db/tenant-manager.js';
import { generateId, hashPassword } from '../security/crypto.js';
import { exportHospitalBackup, onboardHospital } from '../services/backup.service.js';
import { recordAudit } from '../services/audit.service.js';
import { publishDomainEvent } from '../services/sync-bus.service.js';

export const adminRoutes = new Hono<{ Variables: AppVariables }>();
adminRoutes.use('*', requireAuth, requireRoles('admin'));

adminRoutes.get('/overview', async (c) => {
  const db = c.get('db');
  const hospital = c.get('hospital');
  const reg = await tenantManager.getRegistryDb();

  // Least privilege: Admin gets operational metrics & demographics — NOT clinical notes or diagnoses!
  const [counts, departments, staff, doctors, beds, wards, auditLogs, workflows, hospitals, migrations, settings] =
    await Promise.all([
      db.query(`
        SELECT
          (SELECT COUNT(*)::int FROM patients WHERE deleted_at IS NULL) AS total_patients,
          (SELECT COUNT(*)::int FROM doctors) AS total_doctors,
          (SELECT COUNT(*)::int FROM staff) AS total_staff,
          (SELECT COUNT(*)::int FROM opd_visits) AS total_opd,
          (SELECT COUNT(*)::int FROM admissions WHERE status NOT IN ('discharged','cancelled')) AS active_ipd,
          (SELECT COUNT(*)::int FROM beds) AS total_beds,
          (SELECT COUNT(*)::int FROM beds WHERE status = 'occupied') AS occupied_beds,
          (SELECT COALESCE(SUM(total_amount),0)::numeric FROM bills) AS total_billed,
          (SELECT COALESCE(SUM(paid_amount),0)::numeric FROM bills) AS total_collected,
          (SELECT COUNT(*)::int FROM claims) AS total_claims,
          (SELECT COUNT(*)::int FROM workflows WHERE status IN ('pending','requires_review')) AS open_workflows
      `),
      db.query('SELECT * FROM departments ORDER BY name ASC'),
      db.query(
        `SELECT s.*, u.full_name, u.email, u.role, u.status AS user_status, dep.name AS department_name
         FROM staff s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN departments dep ON dep.id = s.department_id
         ORDER BY u.full_name ASC`
      ),
      db.query(
        `SELECT d.*, u.full_name, u.email, u.status AS user_status, dep.name AS department_name
         FROM doctors d
         JOIN users u ON u.id = d.user_id
         LEFT JOIN departments dep ON dep.id = d.department_id
         ORDER BY u.full_name ASC`
      ),
      db.query(
        `SELECT b.*, w.name AS ward_name, w.ward_type, w.daily_rate
         FROM beds b JOIN wards w ON w.id = b.ward_id ORDER BY b.bed_number ASC`
      ),
      db.query('SELECT * FROM wards ORDER BY name ASC'),
      db.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 60'),
      db.query('SELECT * FROM workflows ORDER BY updated_at DESC LIMIT 30'),
      reg.query('SELECT id, code, name, city, state, hms_mode, status, db_name, storage_namespace, is_demo, created_at FROM hospitals ORDER BY created_at ASC'),
      db.query('SELECT version, applied_at FROM schema_migrations ORDER BY applied_at DESC'),
      db.query('SELECT * FROM hospital_settings ORDER BY key ASC'),
    ]);

  return c.json({
    hospital: {
      id: hospital.id,
      code: hospital.code,
      name: hospital.name,
      city: hospital.city,
      hmsMode: hospital.hms_mode,
      dbName: hospital.db_name,
      storageNamespace: hospital.storage_namespace,
      aiExternalApproved: hospital.ai_external_approved,
      isDemo: hospital.is_demo,
    },
    metrics: counts.rows[0],
    departments: departments.rows,
    staff: staff.rows,
    doctors: doctors.rows,
    beds: beds.rows,
    wards: wards.rows,
    auditLogs: auditLogs.rows,
    workflows: workflows.rows,
    registeredHospitals: hospitals.rows,
    appliedMigrations: migrations.rows,
    settings: settings.rows,
  });
});

adminRoutes.post('/departments', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  if (!body.code || !body.name) return c.json({ error: 'code and name required' }, 400);
  const id = generateId('dept');
  await db.query(
    'INSERT INTO departments (id, code, name, description) VALUES ($1,$2,$3,$4)',
    [id, String(body.code).toUpperCase(), String(body.name), String(body.description || '')]
  );
  await recordAudit(db, { hospitalId: auth.hospitalId, actorUserId: auth.userId, actorRole: auth.role, action: 'admin.department_created', resourceType: 'department', resourceId: id });
  return c.json({ id }, 201);
});

adminRoutes.post('/staff', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));
  const { email, fullName, role, password, departmentId, designation, specialization } = body;
  if (!email || !fullName || !role) return c.json({ error: 'email, fullName, and role are required' }, 400);

  const userId = generateId('usr');
  await db.query(
    `INSERT INTO users (id, hospital_id, email, phone, password_hash, full_name, role, department_id, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active')`,
    [userId, auth.hospitalId, String(email).toLowerCase(), body.phone || null, hashPassword(password || 'Welcome@123'), fullName, role, departmentId || null]
  );

  const reg = await tenantManager.getRegistryDb();
  await reg.query(
    `INSERT INTO user_directory (id, email, phone, hospital_id, user_id_in_tenant, role, status)
     VALUES ($1,$2,$3,$4,$5,$6,'active')`,
    [generateId('udir'), String(email).toLowerCase(), body.phone || null, auth.hospitalId, userId, role]
  );

  if (role === 'doctor') {
    await db.query(
      `INSERT INTO doctors (id, user_id, doctor_code, department_id, specialization, qualification, consultation_fee)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [generateId('doc'), userId, `${hospital.code}-DOC-${Math.floor(Math.random() * 900 + 100)}`, departmentId || null, specialization || 'General Medicine', body.qualification || 'MBBS', Number(body.consultationFee || 700)]
    );
  } else {
    await db.query(
      `INSERT INTO staff (id, user_id, employee_code, department_id, designation, phone, joined_at)
       VALUES ($1,$2,$3,$4,$5,$6,CURRENT_DATE)`,
      [generateId('stf'), userId, `${hospital.code}-EMP-${Math.floor(Math.random() * 900 + 100)}`, departmentId || null, designation || role, body.phone || null]
    );
  }

  await recordAudit(db, { hospitalId: auth.hospitalId, actorUserId: auth.userId, actorRole: auth.role, action: 'admin.staff_created', resourceType: 'user', resourceId: userId, metadata: { role } });
  return c.json({ userId, role }, 201);
});

adminRoutes.patch('/beds/:id', async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const allowed = ['available', 'occupied', 'cleaning', 'maintenance'];
  if (!allowed.includes(body.status)) return c.json({ error: 'Invalid bed status' }, 400);
  await db.query(
    `UPDATE beds SET status = $1::text, current_admission_id = CASE WHEN $1::text = 'available' THEN NULL ELSE current_admission_id END, updated_at = NOW() WHERE id = $2`,
    [body.status, id]
  );
  await publishDomainEvent(db, {
    hospitalId: c.get('auth').hospitalId,
    entityType: 'bed',
    entityId: id,
    action: `status:${body.status}`,
    actorUserId: c.get('auth').userId,
    actorRole: c.get('auth').role,
    targetRoles: ['admin', 'reception', 'nursing'],
    summary: `Bed status updated to ${body.status}`,
  });
  return c.json({ success: true });
});

adminRoutes.post('/settings', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  if (!body.key) return c.json({ error: 'key is required' }, 400);
  await db.query(
    `INSERT INTO hospital_settings (key, value_json, updated_by, updated_at)
     VALUES ($1,$2,$3,NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [String(body.key), JSON.stringify(body.value ?? {}), auth.userId]
  );
  return c.json({ success: true });
});

// Trigger hospital-specific logical backup export
adminRoutes.post('/backup', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const result = await exportHospitalBackup(db, auth.hospitalId);
  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'admin.hospital_backup_created',
    resourceType: 'backup',
    resourceId: result.filename,
    metadata: { sizeBytes: result.sizeBytes, checksum: result.checksum },
  });
  return c.json({ backup: result });
});

// Onboard a NEW independent hospital tenant with its own separate PostgreSQL DB
adminRoutes.post('/hospitals/onboard', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (!body.code || !body.name || !body.city || !body.adminEmail || !body.adminPassword) {
    return c.json({ error: 'code, name, city, adminEmail, and adminPassword are required' }, 400);
  }
  const created = await onboardHospital({
    code: body.code,
    name: body.name,
    city: body.city,
    state: body.state,
    phone: body.phone,
    email: body.email,
    hmsMode: body.hmsMode,
    adminEmail: body.adminEmail,
    adminName: body.adminName || 'Hospital Admin',
    adminPassword: body.adminPassword,
  });
  return c.json({ hospital: created }, 201);
});

// Non-clinical patient directory for admin operations
adminRoutes.get('/patients', async (c) => {
  const db = c.get('db');
  const res = await db.query(
    `SELECT id, hospital_patient_id, full_name, gender, phone, email, identity_verified, created_at
     FROM patients WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`
  );
  return c.json({ patients: res.rows });
});
