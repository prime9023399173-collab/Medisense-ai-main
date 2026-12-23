import { Hono } from 'hono';
import { requireAuth, requireRoles, type AppVariables } from '../security/middleware.js';
import { generateId } from '../security/crypto.js';
import { storageService } from '../security/storage.js';
import { createNotification } from '../services/notification.service.js';
import { recordAudit } from '../services/audit.service.js';
import { publishDomainEvent } from '../services/sync-bus.service.js';

export const labRoutes = new Hono<{ Variables: AppVariables }>();
labRoutes.use('*', requireAuth, requireRoles('laboratory'));

labRoutes.get('/dashboard', async (c) => {
  const db = c.get('db');
  const requests = await db.query(
    `SELECT lr.*, p.full_name AS patient_name, p.hospital_patient_id,
            u.full_name AS doctor_name,
            s.sample_barcode, s.sample_type, s.collected_at, s.status AS sample_status,
            r.id AS result_id, r.result_summary, r.parameters_json, r.interpretation,
            r.reference_flag, r.verification_status, r.verified_at, r.rejection_reason
     FROM lab_requests lr
     JOIN patients p ON p.id = lr.patient_id
     JOIN doctors d ON d.id = lr.doctor_id
     JOIN users u ON u.id = d.user_id
     LEFT JOIN lab_samples s ON s.lab_request_id = lr.id
     LEFT JOIN lab_results r ON r.lab_request_id = lr.id
     ORDER BY CASE lr.priority WHEN 'stat' THEN 1 WHEN 'urgent' THEN 2 ELSE 3 END, lr.created_at DESC`
  );
  return c.json({ requests: requests.rows });
});

labRoutes.post('/requests/:id/collect-sample', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  const lrRes = await db.query('SELECT * FROM lab_requests WHERE id = $1', [id]);
  if (!lrRes.rows[0]) return c.json({ error: 'Lab request not found' }, 404);

  const barcode = `BC-${hospital.code}-${Date.now().toString(36).toUpperCase()}`;
  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO lab_samples (id, lab_request_id, sample_barcode, sample_type, collected_by, condition_notes, status)
       VALUES ($1,$2,$3,$4,$5,$6,'collected')`,
      [generateId('smp'), id, barcode, body.sampleType || 'Venous Blood', auth.userId, body.conditionNotes || 'Intact']
    );
    await tx.query(`UPDATE lab_requests SET status = 'sample_collected', updated_at = NOW() WHERE id = $1`, [id]);
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'lab.sample_collected',
    resourceType: 'lab_request',
    resourceId: id,
    metadata: { barcode },
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'lab_request',
    entityId: id,
    action: 'sample_collected',
    patientId: lrRes.rows[0].patient_id,
    admissionId: lrRes.rows[0].admission_id,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['laboratory', 'doctor', 'nursing'],
    summary: `Lab sample collected (${barcode}) for ${lrRes.rows[0].test_name}`,
  });

  return c.json({ success: true, barcode, status: 'sample_collected' });
});

labRoutes.post('/requests/:id/start-processing', async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  await db.query(`UPDATE lab_requests SET status = 'processing', updated_at = NOW() WHERE id = $1`, [id]);
  await db.query(`UPDATE lab_samples SET status = 'processing' WHERE lab_request_id = $1`, [id]);
  return c.json({ success: true, status: 'processing' });
});

// Result entry (STAYS UNVERIFIED — hidden from patient/final doctor reports until verified!)
labRoutes.post('/requests/:id/enter-result', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  if (!body.resultSummary) return c.json({ error: 'resultSummary is required' }, 400);

  const lrRes = await db.query('SELECT * FROM lab_requests WHERE id = $1', [id]);
  if (!lrRes.rows[0]) return c.json({ error: 'Lab request not found' }, 404);

  const flag = ['normal', 'abnormal', 'critical'].includes(body.referenceFlag) ? body.referenceFlag : 'normal';
  const paramsJson = JSON.stringify(Array.isArray(body.parameters) ? body.parameters : []);

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO lab_results (id, lab_request_id, result_summary, parameters_json, interpretation, reference_flag, entered_by, verification_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending_review')
       ON CONFLICT (lab_request_id) DO UPDATE SET
         result_summary = EXCLUDED.result_summary,
         parameters_json = EXCLUDED.parameters_json,
         interpretation = EXCLUDED.interpretation,
         reference_flag = EXCLUDED.reference_flag,
         entered_by = EXCLUDED.entered_by,
         verification_status = 'pending_review',
         version = lab_results.version + 1,
         updated_at = NOW()`,
      [generateId('lres'), id, String(body.resultSummary), paramsJson, String(body.interpretation || ''), flag, auth.userId]
    );
    await tx.query(`UPDATE lab_requests SET status = 'result_entered', updated_at = NOW() WHERE id = $1`, [id]);
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'lab.result_entered_unverified',
    resourceType: 'lab_request',
    resourceId: id,
    metadata: { referenceFlag: flag },
  });

  return c.json({ success: true, status: 'result_entered', verificationStatus: 'pending_review' });
});

// Verify & approve final report -> creates encrypted report doc & notifies doctor + patient
labRoutes.post('/requests/:id/verify', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const approve = body.approve !== false;

  const lrRes = await db.query(
    `SELECT lr.*, p.full_name AS patient_name, p.hospital_patient_id, p.user_id AS patient_user_id,
            d.user_id AS doctor_user_id
     FROM lab_requests lr
     JOIN patients p ON p.id = lr.patient_id
     JOIN doctors d ON d.id = lr.doctor_id
     WHERE lr.id = $1`,
    [id]
  );
  const lr = lrRes.rows[0];
  if (!lr) return c.json({ error: 'Lab request not found' }, 404);

  const resRow = await db.query('SELECT * FROM lab_results WHERE lab_request_id = $1', [id]);
  const result = resRow.rows[0];
  if (!result) return c.json({ error: 'Enter results before verifying' }, 400);

  if (!approve) {
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE lab_results SET verification_status = 'rejected', rejection_reason = $1, verified_by = $2, verified_at = NOW() WHERE lab_request_id = $3`,
        [body.rejectionReason || 'Requires repeat sample / review', auth.userId, id]
      );
      await tx.query(`UPDATE lab_requests SET status = 'rejected', updated_at = NOW() WHERE id = $1`, [id]);
    });
    return c.json({ success: true, status: 'rejected' });
  }

  // Generate private encrypted report document
  const reportText = [
    `MEDISENSE AI — VERIFIED LABORATORY REPORT`,
    `Hospital: ${hospital.name}`,
    `Order: ${lr.order_number} | Test: ${lr.test_name} (${lr.test_code})`,
    `Patient: ${lr.patient_name} (${lr.hospital_patient_id})`,
    `Flag: ${String(result.reference_flag).toUpperCase()}`,
    `Summary: ${result.result_summary}`,
    `Interpretation: ${result.interpretation || 'N/A'}`,
    `Verified By: ${auth.fullName} on ${new Date().toISOString()}`,
  ].join('\n');

  const stored = storageService.saveEncrypted(hospital.storage_namespace, `${lr.order_number}_verified.txt`, Buffer.from(reportText, 'utf8'));
  const docId = generateId('doc');

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO documents (id, hospital_id, patient_id, admission_id, category, title, original_filename, mime_type, size_bytes, storage_key, sha256_hash, source, uploaded_by, visibility, ai_classification, ai_summary)
       VALUES ($1,$2,$3,$4,'lab_report',$5,$6,'text/plain',$7,$8,$9,'Laboratory',$10,'patient_visible','investigation_report',$11)`,
      [docId, auth.hospitalId, lr.patient_id, lr.admission_id, `${lr.test_name} (Verified)`, `${lr.order_number}_verified.txt`, stored.sizeBytes, stored.storageKey, stored.sha256Hash, auth.userId, result.result_summary]
    );
    await tx.query(
      `UPDATE lab_results SET verification_status = 'verified', verified_by = $1, verified_at = NOW(), report_document_id = $2, updated_at = NOW() WHERE lab_request_id = $3`,
      [auth.userId, docId, id]
    );
    await tx.query(`UPDATE lab_requests SET status = 'verified', version = version + 1, updated_at = NOW() WHERE id = $1`, [id]);
    await tx.query(
      `INSERT INTO reports (id, hospital_id, patient_id, report_type, title, source_ref_id, document_id, summary, status, created_by, approved_by)
       VALUES ($1,$2,$3,'lab_report',$4,$5,$6,$7,'final',$8,$8)`,
      [generateId('rep'), auth.hospitalId, lr.patient_id, lr.test_name, id, docId, result.result_summary, auth.userId]
    );
  });

  // Notify ordering doctor + patient
  await createNotification(db, {
    hospitalId: auth.hospitalId,
    recipientUserId: lr.doctor_user_id,
    patientId: lr.patient_id,
    title: `Lab Verified: ${lr.test_name}`,
    message: `${lr.patient_name}'s ${lr.test_name} is verified (${result.reference_flag}).`,
    category: 'laboratory',
    severity: result.reference_flag === 'critical' ? 'critical' : 'success',
  });
  if (lr.patient_user_id) {
    await createNotification(db, {
      hospitalId: auth.hospitalId,
      recipientUserId: lr.patient_user_id,
      patientId: lr.patient_id,
      title: `Your Lab Report is Ready`,
      message: `${lr.test_name} (${lr.order_number}) has been verified and published to your records.`,
      category: 'laboratory',
      severity: 'success',
    });
  }

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'lab.report_verified',
    resourceType: 'lab_request',
    resourceId: id,
    metadata: { documentId: docId, referenceFlag: result.reference_flag },
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'lab_result',
    entityId: id,
    action: 'verified',
    patientId: lr.patient_id,
    admissionId: lr.admission_id,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['laboratory', 'doctor', 'nursing', 'patient', 'insurance', 'billing'],
    targetUserId: lr.patient_user_id || null,
    summary: `Verified lab report published: ${lr.test_name}`,
  });

  return c.json({ success: true, status: 'verified', documentId: docId });
});
