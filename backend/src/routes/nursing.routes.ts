import { Hono } from 'hono';
import { requireAuth, requireRoles, type AppVariables } from '../security/middleware.js';
import { generateId } from '../security/crypto.js';
import { createNotification } from '../services/notification.service.js';
import { recordAudit } from '../services/audit.service.js';
import { publishDomainEvent } from '../services/sync-bus.service.js';

export const nursingRoutes = new Hono<{ Variables: AppVariables }>();
nursingRoutes.use('*', requireAuth, requireRoles('nursing'));

async function saveDailyRecordVersion(
  db: any,
  rec: any,
  changeType: 'created' | 'draft_saved' | 'finalized' | 'correction',
  actor: { userId: string; fullName: string; role: string },
  correctionReason?: string | null
) {
  await db.query(
    `INSERT INTO patient_daily_record_versions
     (id, daily_record_id, version, change_type, correction_reason, changed_by_user_id, changed_by_name, changed_by_role, snapshot_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      generateId('drv'),
      rec.id,
      rec.version,
      changeType,
      correctionReason || null,
      actor.userId,
      actor.fullName,
      actor.role,
      JSON.stringify({
        observed_at: rec.observed_at,
        vitals_json: rec.vitals_json,
        general_condition: rec.general_condition,
        nursing_assessment: rec.nursing_assessment,
        intake_output_json: rec.intake_output_json,
        medication_summary: rec.medication_summary,
        doctor_instructions_summary: rec.doctor_instructions_summary,
        procedures_care: rec.procedures_care,
        investigation_updates: rec.investigation_updates,
        patient_progress: rec.patient_progress,
        alerts_concerns: rec.alerts_concerns,
        custom_fields_json: rec.custom_fields_json,
        status: rec.status,
      }),
    ]
  );
}

nursingRoutes.get('/dashboard', async (c) => {
  const db = c.get('db');
  const [admissions, instructions, vitals, notes, mar, prescriptions, dailyRecords, fieldConfigs, labRequests] = await Promise.all([
    db.query(
      `SELECT adm.*, p.full_name AS patient_name, p.hospital_patient_id, p.blood_group, p.allergies_json,
              w.name AS ward_name, b.bed_number, u.full_name AS doctor_name, d.user_id AS doctor_user_id
       FROM admissions adm
       JOIN patients p ON p.id = adm.patient_id
       LEFT JOIN wards w ON w.id = adm.ward_id
       LEFT JOIN beds b ON b.id = adm.bed_id
       JOIN doctors d ON d.id = adm.admitting_doctor_id
       JOIN users u ON u.id = d.user_id
       WHERE adm.status NOT IN ('discharged', 'cancelled')
       ORDER BY adm.admitted_at DESC`
    ),
    db.query(
      `SELECT di.*, p.full_name AS patient_name, u.full_name AS doctor_name
       FROM doctor_instructions di
       JOIN patients p ON p.id = di.patient_id
       JOIN doctors d ON d.id = di.doctor_id
       JOIN users u ON u.id = d.user_id
       ORDER BY di.created_at DESC LIMIT 40`
    ),
    db.query(
      `SELECT v.*, p.full_name AS patient_name, u.full_name AS nurse_name
       FROM vitals v
       JOIN patients p ON p.id = v.patient_id
       JOIN users u ON u.id = v.recorded_by
       ORDER BY v.recorded_at DESC LIMIT 30`
    ),
    db.query(
      `SELECT nn.*, p.full_name AS patient_name, u.full_name AS nurse_name
       FROM nursing_notes nn
       JOIN patients p ON p.id = nn.patient_id
       JOIN users u ON u.id = nn.nurse_id
       ORDER BY nn.recorded_at DESC LIMIT 30`
    ),
    db.query(
      `SELECT m.*, p.full_name AS patient_name, u.full_name AS nurse_name
       FROM medication_administration m
       JOIN patients p ON p.id = m.patient_id
       JOIN users u ON u.id = m.administered_by
       ORDER BY m.created_at DESC LIMIT 30`
    ),
    db.query(
      `SELECT rx.id, rx.rx_number, rx.patient_id, rx.admission_id, p.full_name AS patient_name,
              rxi.medication_name, rxi.dosage, rxi.frequency, rxi.route
       FROM prescriptions rx
       JOIN patients p ON p.id = rx.patient_id
       JOIN prescription_items rxi ON rxi.prescription_id = rx.id
       WHERE rx.status = 'active'
       ORDER BY rx.created_at DESC LIMIT 30`
    ),
    db.query(
      `SELECT dr.*, p.full_name AS patient_name, p.hospital_patient_id, adm.admission_number, b.bed_number, w.name AS ward_name
       FROM patient_daily_records dr
       JOIN patients p ON p.id = dr.patient_id
       JOIN admissions adm ON adm.id = dr.admission_id
       LEFT JOIN beds b ON b.id = adm.bed_id
       LEFT JOIN wards w ON w.id = adm.ward_id
       ORDER BY dr.observed_at DESC, dr.updated_at DESC
       LIMIT 60`
    ),
    db.query('SELECT * FROM daily_record_field_configs WHERE is_active = TRUE ORDER BY sort_order ASC'),
    db.query(
      `SELECT lr.id, lr.order_number, lr.patient_id, lr.admission_id, lr.test_name, lr.status, lr.priority, lr.updated_at
       FROM lab_requests lr ORDER BY lr.updated_at DESC LIMIT 40`
    ),
  ]);

  return c.json({
    admissions: admissions.rows,
    instructions: instructions.rows,
    vitals: vitals.rows,
    notes: notes.rows,
    mar: mar.rows,
    activePrescriptions: prescriptions.rows,
    dailyRecords: dailyRecords.rows,
    fieldConfigs: fieldConfigs.rows,
    labRequests: labRequests.rows,
  });
});

// =============================================================================
// PART 26: CENTRAL PATIENT DAILY RECORD (with immutable correction history)
// =============================================================================

nursingRoutes.get('/daily-records', async (c) => {
  const db = c.get('db');
  const patientId = c.req.query('patientId');
  const admissionId = c.req.query('admissionId');

  const clauses: string[] = [];
  const params: any[] = [];
  if (patientId) {
    params.push(patientId);
    clauses.push(`dr.patient_id = $${params.length}`);
  }
  if (admissionId) {
    params.push(admissionId);
    clauses.push(`dr.admission_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const [records, fieldConfigs] = await Promise.all([
    db.query(
      `SELECT dr.*, p.full_name AS patient_name, p.hospital_patient_id, adm.admission_number, b.bed_number
       FROM patient_daily_records dr
       JOIN patients p ON p.id = dr.patient_id
       JOIN admissions adm ON adm.id = dr.admission_id
       LEFT JOIN beds b ON b.id = adm.bed_id
       ${where}
       ORDER BY dr.observed_at DESC, dr.updated_at DESC`,
      params
    ),
    db.query('SELECT * FROM daily_record_field_configs WHERE is_active = TRUE ORDER BY sort_order ASC'),
  ]);
  return c.json({ dailyRecords: records.rows, fieldConfigs: fieldConfigs.rows });
});

nursingRoutes.get('/daily-records/:id/history', async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const recRes = await db.query('SELECT * FROM patient_daily_records WHERE id = $1', [id]);
  if (!recRes.rows[0]) return c.json({ error: 'Daily record not found' }, 404);
  const verRes = await db.query(
    'SELECT * FROM patient_daily_record_versions WHERE daily_record_id = $1 ORDER BY version DESC',
    [id]
  );
  return c.json({ record: recRes.rows[0], history: verRes.rows });
});

nursingRoutes.post('/daily-records', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));

  if (!body.patientId || !body.admissionId) {
    return c.json({ error: 'Patient ID and Admission ID are required' }, 400);
  }
  const admRes = await db.query('SELECT id, patient_id, admission_number FROM admissions WHERE id = $1', [body.admissionId]);
  if (!admRes.rows[0] || admRes.rows[0].patient_id !== body.patientId) {
    return c.json({ error: 'Admission does not match selected patient' }, 400);
  }

  const id = generateId('dr');
  const recordNumber = `${hospital.code}-DR-${Date.now().toString(36).toUpperCase()}`;
  const status = body.finalize ? 'finalized' : 'draft';
  const observedAt = body.observedAt ? new Date(body.observedAt).toISOString() : new Date().toISOString();
  const hasAlert = Boolean(body.hasAlert || (body.alertsConcerns && String(body.alertsConcerns).trim().length > 0));

  const rec = await db.transaction(async (tx) => {
    const ins = await tx.query<any>(
      `INSERT INTO patient_daily_records
       (id, hospital_id, record_number, patient_id, admission_id, observed_at, vitals_json, general_condition,
        nursing_assessment, intake_output_json, medication_summary, doctor_instructions_summary, procedures_care,
        investigation_updates, patient_progress, alerts_concerns, custom_fields_json, has_alert, status, version,
        nurse_id, nurse_name, last_edited_by, last_edited_by_name, finalized_by, finalized_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,1,$20,$21,$20,$21,$22,$23)
       RETURNING *`,
      [
        id,
        auth.hospitalId,
        recordNumber,
        body.patientId,
        body.admissionId,
        observedAt,
        JSON.stringify(body.vitals || {}),
        String(body.generalCondition || 'Stable'),
        String(body.nursingAssessment || ''),
        JSON.stringify(body.intakeOutput || {}),
        String(body.medicationSummary || ''),
        String(body.doctorInstructionsSummary || ''),
        String(body.proceduresCare || ''),
        String(body.investigationUpdates || ''),
        String(body.patientProgress || ''),
        String(body.alertsConcerns || ''),
        JSON.stringify(body.customFields || {}),
        hasAlert,
        status,
        auth.userId,
        auth.fullName,
        status === 'finalized' ? auth.userId : null,
        status === 'finalized' ? new Date().toISOString() : null,
      ]
    );
    const created = ins.rows[0];
    await saveDailyRecordVersion(tx, created, status === 'finalized' ? 'finalized' : 'created', {
      userId: auth.userId,
      fullName: auth.fullName,
      role: auth.role,
    });
    return created;
  });

  if (status === 'finalized' || hasAlert) {
    await createNotification(db, {
      hospitalId: auth.hospitalId,
      recipientRole: 'doctor',
      patientId: body.patientId,
      title: hasAlert ? `Daily Record Alert (${admRes.rows[0].admission_number})` : `Daily Nursing Record Finalized`,
      message: `${auth.fullName} ${status === 'finalized' ? 'finalized' : 'logged'} ${recordNumber}: ${body.alertsConcerns || body.patientProgress || body.generalCondition || 'Updated'}`.slice(0, 220),
      category: 'nursing',
      severity: hasAlert ? 'warning' : 'info',
      relatedEntityType: 'daily_record',
      relatedEntityId: id,
    });
  }

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'daily_record',
    entityId: id,
    action: status === 'finalized' ? 'finalized' : 'draft_created',
    entityVersion: 1,
    patientId: body.patientId,
    admissionId: body.admissionId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor', 'admin'],
    summary: `Daily Record ${recordNumber} (${status}) by ${auth.fullName}`,
    payload: { recordNumber, status, hasAlert },
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: `nursing.daily_record_${status}`,
    resourceType: 'patient_daily_record',
    resourceId: id,
    metadata: { recordNumber, patientId: body.patientId, admissionId: body.admissionId, hasAlert },
  });

  return c.json({ dailyRecord: rec }, 201);
});

// Edit draft OR post immutable correction to finalized/amended record (optimistic concurrency lock!)
nursingRoutes.put('/daily-records/:id', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  const existingRes = await db.query<any>('SELECT * FROM patient_daily_records WHERE id = $1', [id]);
  const existing = existingRes.rows[0];
  if (!existing) return c.json({ error: 'Daily record not found' }, 404);

  if (body.baseVersion !== undefined && Number(body.baseVersion) !== Number(existing.version)) {
    return c.json(
      {
        error: 'Concurrency conflict: another staff member updated this record. Refresh to view the latest version before saving.',
        conflict: true,
        serverVersion: existing.version,
        latestRecord: existing,
      },
      409
    );
  }

  const isCorrection = existing.status === 'finalized' || existing.status === 'amended';
  const correctionReason = String(body.correctionReason || '').trim();
  if (isCorrection && !correctionReason) {
    return c.json({ error: 'A correction reason is required when amending a finalized clinical record.' }, 400);
  }

  const nextVersion = Number(existing.version) + 1;
  const nextStatus = isCorrection ? 'amended' : body.finalize ? 'finalized' : 'draft';
  const hasAlert = Boolean(
    body.hasAlert !== undefined
      ? body.hasAlert
      : (body.alertsConcerns !== undefined ? String(body.alertsConcerns).trim().length > 0 : existing.has_alert)
  );

  const updated = await db.transaction(async (tx) => {
    const updRes = await tx.query<any>(
      `UPDATE patient_daily_records
       SET observed_at = COALESCE($1, observed_at),
           vitals_json = COALESCE($2, vitals_json),
           general_condition = COALESCE($3, general_condition),
           nursing_assessment = COALESCE($4, nursing_assessment),
           intake_output_json = COALESCE($5, intake_output_json),
           medication_summary = COALESCE($6, medication_summary),
           doctor_instructions_summary = COALESCE($7, doctor_instructions_summary),
           procedures_care = COALESCE($8, procedures_care),
           investigation_updates = COALESCE($9, investigation_updates),
           patient_progress = COALESCE($10, patient_progress),
           alerts_concerns = COALESCE($11, alerts_concerns),
           custom_fields_json = COALESCE($12, custom_fields_json),
           has_alert = $13,
           status = $14::text,
           version = $15,
           last_edited_by = $16,
           last_edited_by_name = $17,
           finalized_by = CASE WHEN $14::text = 'finalized' THEN $16 ELSE finalized_by END,
           finalized_at = CASE WHEN $14::text = 'finalized' THEN NOW() ELSE finalized_at END,
           updated_at = NOW()
           WHERE id = $18 AND version = $19
       RETURNING *`,
      [
        body.observedAt ? new Date(body.observedAt).toISOString() : null,
        body.vitals ? JSON.stringify(body.vitals) : null,
        body.generalCondition ?? null,
        body.nursingAssessment ?? null,
        body.intakeOutput ? JSON.stringify(body.intakeOutput) : null,
        body.medicationSummary ?? null,
        body.doctorInstructionsSummary ?? null,
        body.proceduresCare ?? null,
        body.investigationUpdates ?? null,
        body.patientProgress ?? null,
        body.alertsConcerns ?? null,
        body.customFields ? JSON.stringify(body.customFields) : null,
        hasAlert,
        nextStatus,
        nextVersion,
        auth.userId,
        auth.fullName,
        id,
        Number(existing.version),
      ]
    );
    const rec = updRes.rows[0];
    if (!rec) {
      throw new Error('Concurrency conflict: daily record changed before save');
    }
    await saveDailyRecordVersion(
      tx,
      rec,
      isCorrection ? 'correction' : nextStatus === 'finalized' ? 'finalized' : 'draft_saved',
      { userId: auth.userId, fullName: auth.fullName, role: auth.role },
      isCorrection ? correctionReason : null
    );
    return rec;
  });

  await createNotification(db, {
    hospitalId: auth.hospitalId,
    recipientRole: 'doctor',
    patientId: updated.patient_id,
    title: isCorrection ? `Correction Logged: ${updated.record_number}` : `Daily Record Updated: ${updated.record_number}`,
    message: isCorrection
      ? `${auth.fullName} amended v${nextVersion}: ${correctionReason}`
      : `${auth.fullName} updated daily record (${updated.status}, v${nextVersion}).`,
    category: 'nursing',
    severity: isCorrection || hasAlert ? 'warning' : 'info',
    relatedEntityType: 'daily_record',
    relatedEntityId: id,
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'daily_record',
    entityId: id,
    action: isCorrection ? 'corrected' : nextStatus === 'finalized' ? 'finalized' : 'updated',
    entityVersion: nextVersion,
    patientId: updated.patient_id,
    admissionId: updated.admission_id,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor', 'admin'],
    summary: `Daily Record ${updated.record_number} v${nextVersion} (${nextStatus})`,
    payload: { correctionReason: isCorrection ? correctionReason : undefined },
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: isCorrection ? 'nursing.daily_record_corrected' : 'nursing.daily_record_updated',
    resourceType: 'patient_daily_record',
    resourceId: id,
    metadata: { version: nextVersion, status: nextStatus, reason: isCorrection ? correctionReason : undefined },
  });

  return c.json({ dailyRecord: updated });
});

nursingRoutes.post('/daily-records/:id/finalize', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  const existingRes = await db.query<any>('SELECT * FROM patient_daily_records WHERE id = $1', [id]);
  const existing = existingRes.rows[0];
  if (!existing) return c.json({ error: 'Daily record not found' }, 404);
  if (body.baseVersion !== undefined && Number(body.baseVersion) !== Number(existing.version)) {
    return c.json({ error: 'Concurrency conflict: reload record before finalizing.', conflict: true, serverVersion: existing.version }, 409);
  }
  if (existing.status === 'finalized' || existing.status === 'amended') {
    return c.json({ dailyRecord: existing, alreadyFinalized: true });
  }

  const nextVersion = Number(existing.version) + 1;
  const updated = await db.transaction(async (tx) => {
    const res = await tx.query<any>(
      `UPDATE patient_daily_records
       SET status = 'finalized', version = $1, finalized_by = $2, finalized_at = NOW(), last_edited_by = $2, last_edited_by_name = $3, updated_at = NOW()
       WHERE id = $4 AND version = $5 RETURNING *`,
      [nextVersion, auth.userId, auth.fullName, id, Number(existing.version)]
    );
    const rec = res.rows[0];
    if (!rec) throw new Error('Concurrency conflict: daily record changed before finalization');
    await saveDailyRecordVersion(tx, rec, 'finalized', { userId: auth.userId, fullName: auth.fullName, role: auth.role });
    return rec;
  });

  await createNotification(db, {
    hospitalId: auth.hospitalId,
    recipientRole: 'doctor',
    patientId: updated.patient_id,
    title: `Daily Record Finalized: ${updated.record_number}`,
    message: `${auth.fullName} finalized v${nextVersion} for review.`,
    category: 'nursing',
    severity: updated.has_alert ? 'warning' : 'info',
    relatedEntityType: 'daily_record',
    relatedEntityId: id,
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'daily_record',
    entityId: id,
    action: 'finalized',
    entityVersion: nextVersion,
    patientId: updated.patient_id,
    admissionId: updated.admission_id,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor', 'admin'],
    summary: `Daily Record ${updated.record_number} finalized (v${nextVersion})`,
  });

  return c.json({ dailyRecord: updated });
});

nursingRoutes.post('/vitals', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId) return c.json({ error: 'patientId is required' }, 400);

  const id = generateId('vit');
  await db.query(
    `INSERT INTO vitals (id, hospital_id, patient_id, admission_id, recorded_by, temperature_c, heart_rate, bp_systolic, bp_diastolic, spo2, respiratory_rate, blood_glucose, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      id,
      auth.hospitalId,
      body.patientId,
      body.admissionId || null,
      auth.userId,
      body.temperatureC ?? null,
      body.heartRate ?? null,
      body.bpSystolic ?? null,
      body.bpDiastolic ?? null,
      body.spo2 ?? null,
      body.respiratoryRate ?? null,
      body.bloodGlucose ?? null,
      body.notes || '',
    ]
  );

  const critical =
    (body.spo2 && Number(body.spo2) < 92) ||
    (body.bpSystolic && Number(body.bpSystolic) >= 160) ||
    (body.temperatureC && Number(body.temperatureC) >= 39.2);

  if (critical) {
    await createNotification(db, {
      hospitalId: auth.hospitalId,
      recipientRole: 'doctor',
      patientId: body.patientId,
      title: 'Abnormal Vitals Recorded',
      message: `${auth.fullName} logged critical vitals (SpO2: ${body.spo2 ?? '-'}%, BP: ${body.bpSystolic ?? '-'}/${body.bpDiastolic ?? '-'}, Temp: ${body.temperatureC ?? '-'}C).`,
      category: 'nursing',
      severity: 'critical',
    });
  }

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'vitals',
    entityId: id,
    action: critical ? 'critical_recorded' : 'recorded',
    patientId: body.patientId,
    admissionId: body.admissionId || null,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor'],
    summary: `Vitals logged by ${auth.fullName}${critical ? ' (CRITICAL)' : ''}`,
  });

  return c.json({ id, critical }, 201);
});

nursingRoutes.post('/notes', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId || !body.content) return c.json({ error: 'patientId and content are required' }, 400);

  const id = generateId('nn');
  await db.query(
    `INSERT INTO nursing_notes (id, hospital_id, patient_id, admission_id, nurse_id, note_type, content, is_escalated)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, auth.hospitalId, body.patientId, body.admissionId || null, auth.userId, body.noteType || 'observation', String(body.content), Boolean(body.isEscalated)]
  );

  await createNotification(db, {
    hospitalId: auth.hospitalId,
    recipientRole: 'doctor',
    patientId: body.patientId,
    title: body.isEscalated ? 'Urgent Nursing Escalation' : 'New Nursing Update',
    message: `${auth.fullName}: ${String(body.content).slice(0, 140)}`,
    category: 'nursing',
    severity: body.isEscalated ? 'warning' : 'info',
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'nursing_note',
    entityId: id,
    action: body.isEscalated ? 'escalated' : 'created',
    patientId: body.patientId,
    admissionId: body.admissionId || null,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor'],
    summary: `Nursing note by ${auth.fullName}${body.isEscalated ? ' (ESCALATED)' : ''}`,
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'nursing.note_added',
    resourceType: 'nursing_note',
    resourceId: id,
    metadata: { patientId: body.patientId, escalated: Boolean(body.isEscalated) },
  });

  return c.json({ id }, 201);
});

nursingRoutes.post('/instructions/:id/status', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const status = ['acknowledged', 'completed'].includes(body.status) ? body.status : 'acknowledged';
  const res = await db.query<any>(
    `UPDATE doctor_instructions
     SET status = $1::text, acknowledged_by = $2, completed_at = CASE WHEN $1::text = 'completed' THEN NOW() ELSE completed_at END
     WHERE id = $3
     RETURNING patient_id, admission_id, instruction`,
    [status, auth.userId, id]
  );
  const row = res.rows[0];
  if (!row) return c.json({ error: 'Doctor instruction not found' }, 404);
  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'doctor_instruction',
    entityId: id,
    action: `status:${status}`,
    patientId: row?.patient_id || null,
    admissionId: row?.admission_id || null,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor'],
    summary: `Doctor instruction ${status} by ${auth.fullName}`,
  });
  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: `nursing.instruction_${status}`,
    resourceType: 'doctor_instruction',
    resourceId: id,
    metadata: { patientId: row.patient_id, admissionId: row.admission_id, instruction: row.instruction },
  });
  return c.json({ success: true, status });
});

nursingRoutes.post('/mar', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId || !body.medicationName || !body.dosage) {
    return c.json({ error: 'patientId, medicationName, and dosage are required' }, 400);
  }
  const id = generateId('mar');
  await db.query(
    `INSERT INTO medication_administration (id, hospital_id, patient_id, admission_id, prescription_id, medication_name, dosage, route, scheduled_time, administered_time, status, administered_by, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),NOW(),$9,$10,$11)`,
    [id, auth.hospitalId, body.patientId, body.admissionId || null, body.prescriptionId || null, body.medicationName, body.dosage, body.route || 'oral', body.status || 'given', auth.userId, body.notes || '']
  );
  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'mar',
    entityId: id,
    action: body.status || 'given',
    patientId: body.patientId,
    admissionId: body.admissionId || null,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor'],
    summary: `MAR: ${body.medicationName} ${body.dosage} marked ${body.status || 'given'}`,
  });
  return c.json({ id }, 201);
});

nursingRoutes.patch('/admissions/:id/checklist', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const res = await db.query<any>(
    `UPDATE admissions SET discharge_checklist_json = $1, updated_at = NOW() WHERE id = $2 RETURNING patient_id`,
    [JSON.stringify(body.checklist || {}), id]
  );
  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'admission',
    entityId: id,
    action: 'checklist_updated',
    patientId: res.rows[0]?.patient_id || null,
    admissionId: id,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor', 'billing', 'admin'],
    summary: `Discharge checklist updated by ${auth.fullName}`,
  });
  return c.json({ success: true });
});
