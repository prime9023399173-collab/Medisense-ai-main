import { Hono } from 'hono';
import { requireAuth, requireRoles, resolvePatientIdForUser, type AppVariables } from '../security/middleware.js';
import { tenantManager } from '../db/tenant-manager.js';
import { generateId } from '../security/crypto.js';
import { recordAudit } from '../services/audit.service.js';

export const patientRoutes = new Hono<{ Variables: AppVariables }>();
patientRoutes.use('*', requireAuth, requireRoles('patient'));

async function getMyPatientId(c: any): Promise<string | null> {
  return resolvePatientIdForUser(c.get('db'), c.get('auth').userId);
}

// Complete patient portal bundle (only verified own records inside own hospital DB)
patientRoutes.get('/dashboard', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const patientId = await getMyPatientId(c);
  if (!patientId) return c.json({ error: 'Patient profile not linked' }, 404);

  const [
    profile,
    prescriptions,
    labReports,
    appointments,
    admissions,
    bills,
    policies,
    claims,
    discharges,
    documents,
    consents,
    devices,
    notifications,
  ] = await Promise.all([
    db.query('SELECT * FROM patients WHERE id = $1', [patientId]),
    db.query(
      `SELECT p.*, u.full_name AS doctor_name, d.specialization
       FROM prescriptions p
       JOIN doctors d ON d.id = p.doctor_id
       JOIN users u ON u.id = d.user_id
       WHERE p.patient_id = $1
       ORDER BY p.created_at DESC`,
      [patientId]
    ),
    // STRICT SAFETY: Unverified lab reports NEVER appear in patient portal
    db.query(
      `SELECT lr.id, lr.order_number, lr.test_code, lr.test_name, lr.category, lr.priority, lr.status, lr.created_at,
              r.result_summary, r.parameters_json, r.interpretation, r.reference_flag, r.verified_at, r.report_document_id,
              u.full_name AS ordered_by_name
       FROM lab_requests lr
       LEFT JOIN lab_results r ON r.lab_request_id = lr.id AND r.verification_status = 'verified'
       JOIN doctors d ON d.id = lr.doctor_id
       JOIN users u ON u.id = d.user_id
       WHERE lr.patient_id = $1 AND lr.status = 'verified'
       ORDER BY lr.updated_at DESC`,
      [patientId]
    ),
    db.query(
      `SELECT a.*, u.full_name AS doctor_name, dep.name AS department_name
       FROM appointments a
       JOIN doctors d ON d.id = a.doctor_id
       JOIN users u ON u.id = d.user_id
       LEFT JOIN departments dep ON dep.id = a.department_id
       WHERE a.patient_id = $1
       ORDER BY a.appointment_date DESC, a.slot_time DESC`,
      [patientId]
    ),
    db.query(
      `SELECT adm.*, w.name AS ward_name, b.bed_number, u.full_name AS doctor_name
       FROM admissions adm
       LEFT JOIN wards w ON w.id = adm.ward_id
       LEFT JOIN beds b ON b.id = adm.bed_id
       JOIN doctors d ON d.id = adm.admitting_doctor_id
       JOIN users u ON u.id = d.user_id
       WHERE adm.patient_id = $1
       ORDER BY adm.admitted_at DESC`,
      [patientId]
    ),
    db.query('SELECT * FROM bills WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
    db.query('SELECT * FROM insurance_policies WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
    db.query('SELECT * FROM claims WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
    db.query(
      `SELECT ds.*, u.full_name AS doctor_name
       FROM discharge_summaries ds
       JOIN doctors d ON d.id = ds.doctor_id
       JOIN users u ON u.id = d.user_id
       WHERE ds.patient_id = $1 AND ds.status = 'approved'
       ORDER BY ds.approved_at DESC`,
      [patientId]
    ),
    db.query(
      `SELECT id, category, title, original_filename, mime_type, size_bytes, source, ai_classification, ai_summary, version, created_at
       FROM documents
       WHERE patient_id = $1 AND deleted_at IS NULL AND visibility IN ('authorized', 'patient_visible', 'billing_visible')
       ORDER BY created_at DESC`,
      [patientId]
    ),
    db.query('SELECT * FROM consent_records WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
    db.query(
      'SELECT id, device_name, device_type, last_seen_at, last_sync_version, status, created_at FROM devices WHERE user_id = $1 ORDER BY created_at DESC',
      [auth.userId]
    ),
    db.query(
      `SELECT * FROM notifications
       WHERE patient_id = $1 OR recipient_user_id = $2
       ORDER BY created_at DESC LIMIT 30`,
      [patientId, auth.userId]
    ),
  ]);

  // Attach prescription items
  const rxItems = prescriptions.rows.length
    ? await db.query(
        'SELECT * FROM prescription_items WHERE prescription_id = ANY($1::text[])',
        [prescriptions.rows.map((p: any) => p.id)]
      )
    : { rows: [] };
  const itemsByRx = new Map<string, any[]>();
  for (const item of rxItems.rows as any[]) {
    const arr = itemsByRx.get(item.prescription_id) || [];
    arr.push(item);
    itemsByRx.set(item.prescription_id, arr);
  }

  // Also check cross-hospital consents in registry (no auto-merging!)
  const reg = await tenantManager.getRegistryDb();
  const xConsents = await reg.query(
    `SELECT chc.*, th.name AS target_hospital_name, sh.name AS source_hospital_name
     FROM cross_hospital_consents chc
     JOIN hospitals sh ON sh.id = chc.source_hospital_id
     JOIN hospitals th ON th.id = chc.target_hospital_id
     WHERE (chc.source_hospital_id = $1 AND chc.source_patient_id = $2)
        OR (chc.target_hospital_id = $1 AND chc.target_patient_id = $2)
     ORDER BY chc.created_at DESC`,
    [hospital.id, patientId]
  );

  return c.json({
    hospital: { id: hospital.id, code: hospital.code, name: hospital.name, city: hospital.city },
    profile: profile.rows[0],
    syncVersion: profile.rows[0]?.version || 1,
    syncedAt: new Date().toISOString(),
    prescriptions: prescriptions.rows.map((p: any) => ({ ...p, items: itemsByRx.get(p.id) || [] })),
    labReports: labReports.rows,
    appointments: appointments.rows,
    admissions: admissions.rows,
    bills: bills.rows,
    insurancePolicies: policies.rows,
    claims: claims.rows,
    dischargeSummaries: discharges.rows,
    documents: documents.rows,
    consents: consents.rows,
    crossHospitalConsents: xConsents.rows,
    devices: devices.rows,
    notifications: notifications.rows,
  });
});

// Update patient contact & emergency info with optimistic version conflict detection!
patientRoutes.patch('/profile', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const patientId = await getMyPatientId(c);
  if (!patientId) return c.json({ error: 'Patient profile not found' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const clientVersion = body.version !== undefined ? Number(body.version) : null;

  const curRes = await db.query('SELECT * FROM patients WHERE id = $1', [patientId]);
  const cur = curRes.rows[0];
  if (!cur) return c.json({ error: 'Patient not found' }, 404);

  if (clientVersion !== null && clientVersion !== cur.version) {
    await db.query(
      `INSERT INTO sync_events (id, hospital_id, patient_id, entity_type, entity_id, client_version, server_version, status, conflict_detail)
       VALUES ($1,$2,$3,'patient_profile',$3,$4,$5,'conflict',$6)`,
      [generateId('syn'), auth.hospitalId, patientId, clientVersion, cur.version, 'Version mismatch during offline sync']
    );
    return c.json(
      {
        error: 'Sync conflict detected: server has a newer version of your profile.',
        conflict: true,
        serverVersion: cur.version,
        serverRecord: cur,
      },
      409
    );
  }

  const nextVersion = cur.version + 1;
  await db.query(
    `UPDATE patients
     SET address = COALESCE($1, address),
         emergency_contact_name = COALESCE($2, emergency_contact_name),
         emergency_contact_phone = COALESCE($3, emergency_contact_phone),
         emergency_contact_relation = COALESCE($4, emergency_contact_relation),
         version = $5,
         updated_at = NOW()
     WHERE id = $6`,
    [
      body.address ?? null,
      body.emergencyContactName ?? null,
      body.emergencyContactPhone ?? null,
      body.emergencyContactRelation ?? null,
      nextVersion,
      patientId,
    ]
  );

  await db.query(
    `INSERT INTO sync_events (id, hospital_id, patient_id, entity_type, entity_id, client_version, server_version, status)
     VALUES ($1,$2,$3,'patient_profile',$3,$4,$5,'synced')`,
    [generateId('syn'), auth.hospitalId, patientId, clientVersion ?? cur.version, nextVersion]
  );

  const updated = await db.query('SELECT * FROM patients WHERE id = $1', [patientId]);
  return c.json({ profile: updated.rows[0], version: nextVersion });
});

// Versioned offline-sync pull/push endpoint (modular for web PWA + native mobile)
patientRoutes.post('/sync', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const patientId = await getMyPatientId(c);
  if (!patientId) return c.json({ error: 'Patient profile not found' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const clientVersion = Number(body.lastSyncVersion || 0);
  const deviceId = body.deviceId ? String(body.deviceId) : null;
  const pendingUpdates = Array.isArray(body.pendingUpdates) ? body.pendingUpdates : [];

  const conflicts: any[] = [];
  const applied: string[] = [];

  for (const upd of pendingUpdates) {
    if (upd.entityType === 'patient_profile') {
      const pRes = await db.query('SELECT version FROM patients WHERE id = $1', [patientId]);
      const serverVersion = pRes.rows[0]?.version || 1;
      if (Number(upd.baseVersion || 0) !== serverVersion) {
        conflicts.push({ entityType: 'patient_profile', id: patientId, clientVersion: upd.baseVersion, serverVersion });
        await db.query(
          `INSERT INTO sync_events (id, hospital_id, patient_id, device_id, entity_type, entity_id, client_version, server_version, status, conflict_detail)
           VALUES ($1,$2,$3,$4,'patient_profile',$3,$5,$6,'conflict','Queued offline update conflicted with newer server record')`,
          [generateId('syn'), auth.hospitalId, patientId, deviceId, upd.baseVersion || 0, serverVersion]
        );
      } else {
        const nextVer = serverVersion + 1;
        await db.query(
          `UPDATE patients SET address = COALESCE($1, address), emergency_contact_phone = COALESCE($2, emergency_contact_phone), version = $3, updated_at = NOW() WHERE id = $4`,
          [upd.data?.address ?? null, upd.data?.emergencyContactPhone ?? null, nextVer, patientId]
        );
        applied.push(upd.idempotencyKey || 'patient_profile');
      }
    }
  }

  const profileRes = await db.query('SELECT * FROM patients WHERE id = $1', [patientId]);
  const serverVersion = profileRes.rows[0]?.version || 1;

  if (deviceId) {
    await db.query('UPDATE devices SET last_seen_at = NOW(), last_sync_version = $1 WHERE id = $2 AND user_id = $3', [
      serverVersion,
      deviceId,
      auth.userId,
    ]);
  }

  const [rxRes, labRes, billRes, dsRes] = await Promise.all([
    db.query('SELECT id, rx_number, diagnosis_summary, status, version, created_at FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
    db.query(`SELECT id, order_number, test_name, status, version, updated_at FROM lab_requests WHERE patient_id = $1 AND status = 'verified' ORDER BY updated_at DESC`, [patientId]),
    db.query('SELECT id, bill_number, total_amount, balance_amount, status, version, updated_at FROM bills WHERE patient_id = $1 ORDER BY updated_at DESC', [patientId]),
    db.query(`SELECT id, admission_id, diagnosis_at_discharge, follow_up_instructions, approved_at, version FROM discharge_summaries WHERE patient_id = $1 AND status = 'approved'`, [patientId]),
  ]);

  return c.json({
    hospitalId: auth.hospitalId,
    patientId,
    previousClientVersion: clientVersion,
    serverVersion,
    syncedAt: new Date().toISOString(),
    applied,
    conflicts,
    snapshot: {
      profile: profileRes.rows[0],
      prescriptions: rxRes.rows,
      verifiedLabs: labRes.rows,
      bills: billRes.rows,
      dischargeSummaries: dsRes.rows,
    },
  });
});

// Consent management (in-hospital & explicit cross-hospital sharing)
patientRoutes.post('/consents', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const patientId = await getMyPatientId(c);
  if (!patientId) return c.json({ error: 'Patient profile not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const id = generateId('con');

  await db.query(
    `INSERT INTO consent_records (id, hospital_id, patient_id, grantee_type, grantee_id, purpose, scope, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'granted')`,
    [
      id,
      auth.hospitalId,
      patientId,
      String(body.granteeType || 'external_doctor'),
      String(body.granteeId || 'unspecified'),
      String(body.purpose || 'Care coordination'),
      String(body.scope || 'labs,prescriptions'),
    ]
  );

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'consent.granted',
    resourceType: 'consent',
    resourceId: id,
  });

  const res = await db.query('SELECT * FROM consent_records WHERE id = $1', [id]);
  return c.json({ consent: res.rows[0] }, 201);
});

patientRoutes.post('/consents/:id/revoke', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const patientId = await getMyPatientId(c);
  if (!patientId) return c.json({ error: 'Patient profile not found' }, 404);
  const id = c.req.param('id');
  await db.query(
    `UPDATE consent_records SET status = 'revoked', revoked_at = NOW() WHERE id = $1 AND patient_id = $2`,
    [id, patientId]
  );
  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'consent.revoked',
    resourceType: 'consent',
    resourceId: id,
  });
  return c.json({ success: true });
});

patientRoutes.post('/devices/:id/revoke', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const deviceId = c.req.param('id');
  await db.query(`UPDATE devices SET status = 'revoked' WHERE id = $1 AND user_id = $2`, [deviceId, auth.userId]);
  await db.query(`UPDATE sessions SET revoked_at = NOW() WHERE device_id = $1 AND user_id = $2`, [deviceId, auth.userId]);
  return c.json({ success: true });
});
