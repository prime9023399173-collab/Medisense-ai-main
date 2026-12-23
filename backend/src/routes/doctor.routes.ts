import { Hono } from 'hono';
import { requireAuth, requireRoles, resolveDoctorIdForUser, type AppVariables } from '../security/middleware.js';
import { generateId } from '../security/crypto.js';
import { createWorkflow } from '../services/workflow.service.js';
import { createNotification } from '../services/notification.service.js';
import { recordAudit } from '../services/audit.service.js';
import { runHospitalAi } from '../services/ai.service.js';
import { publishDomainEvent } from '../services/sync-bus.service.js';

export const doctorRoutes = new Hono<{ Variables: AppVariables }>();
doctorRoutes.use('*', requireAuth, requireRoles('doctor'));

doctorRoutes.get('/dashboard', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const doctorId = await resolveDoctorIdForUser(db, auth.userId);
  if (!doctorId) return c.json({ error: 'Doctor profile not found' }, 404);

  const [patients, opdQueue, admissions, prescriptions, labOrders, nursingUpdates, dailyRecords, discharges, departments, allDoctors] =
    await Promise.all([
      db.query('SELECT * FROM patients WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 50'),
      db.query(
        `SELECT v.*, p.full_name AS patient_name, p.hospital_patient_id, p.allergies_json
         FROM opd_visits v JOIN patients p ON p.id = v.patient_id
         WHERE v.doctor_id = $1 AND v.status IN ('waiting', 'in_consultation')
         ORDER BY v.visit_date ASC`,
        [doctorId]
      ),
      db.query(
        `SELECT adm.*, p.full_name AS patient_name, p.hospital_patient_id, p.allergies_json, p.blood_group,
                w.name AS ward_name, b.bed_number
         FROM admissions adm
         JOIN patients p ON p.id = adm.patient_id
         LEFT JOIN wards w ON w.id = adm.ward_id
         LEFT JOIN beds b ON b.id = adm.bed_id
         WHERE adm.status != 'cancelled'
         ORDER BY adm.admitted_at DESC LIMIT 30`
      ),
      db.query(
        `SELECT rx.*, p.full_name AS patient_name, p.hospital_patient_id
         FROM prescriptions rx JOIN patients p ON p.id = rx.patient_id
         ORDER BY rx.created_at DESC LIMIT 30`
      ),
      db.query(
        `SELECT lr.*, p.full_name AS patient_name, p.hospital_patient_id,
                r.result_summary, r.parameters_json, r.reference_flag, r.verification_status, r.verified_at
         FROM lab_requests lr
         JOIN patients p ON p.id = lr.patient_id
         LEFT JOIN lab_results r ON r.lab_request_id = lr.id AND r.verification_status = 'verified'
         ORDER BY lr.created_at DESC LIMIT 30`
      ),
      db.query(
        `SELECT nn.*, p.full_name AS patient_name, u.full_name AS nurse_name
         FROM nursing_notes nn
         JOIN patients p ON p.id = nn.patient_id
         JOIN users u ON u.id = nn.nurse_id
         ORDER BY nn.recorded_at DESC LIMIT 20`
      ),
      db.query(
        `SELECT dr.*, p.full_name AS patient_name, p.hospital_patient_id, adm.admission_number, b.bed_number, w.name AS ward_name
         FROM patient_daily_records dr
         JOIN patients p ON p.id = dr.patient_id
         JOIN admissions adm ON adm.id = dr.admission_id
         LEFT JOIN beds b ON b.id = adm.bed_id
         LEFT JOIN wards w ON w.id = adm.ward_id
         ORDER BY dr.observed_at DESC, dr.updated_at DESC LIMIT 30`
      ),
      db.query(
        `SELECT ds.*, p.full_name AS patient_name, p.hospital_patient_id, adm.admission_number
         FROM discharge_summaries ds
         JOIN patients p ON p.id = ds.patient_id
         JOIN admissions adm ON adm.id = ds.admission_id
         ORDER BY ds.updated_at DESC LIMIT 20`
      ),
      db.query('SELECT * FROM departments WHERE is_active = TRUE ORDER BY name ASC'),
      db.query(
        `SELECT d.id, u.full_name, d.specialization, d.department_id
         FROM doctors d JOIN users u ON u.id = d.user_id ORDER BY u.full_name ASC`
      ),
    ]);

  return c.json({
    doctorId,
    patients: patients.rows,
    opdQueue: opdQueue.rows,
    admissions: admissions.rows,
    prescriptions: prescriptions.rows,
    labOrders: labOrders.rows,
    nursingUpdates: nursingUpdates.rows,
    dailyRecords: dailyRecords.rows,
    discharges: discharges.rows,
    departments: departments.rows,
    doctors: allDoctors.rows,
  });
});

// Read-only view of authorized Nursing Patient Daily Records + history for clinical coordination
doctorRoutes.get('/daily-records/:id/history', async (c) => {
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

// Full longitudinal patient chart
doctorRoutes.get('/patients/:id', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const patientId = c.req.param('id');

  const pRes = await db.query('SELECT * FROM patients WHERE id = $1 AND deleted_at IS NULL', [patientId]);
  if (!pRes.rows[0]) return c.json({ error: 'Patient not found in this hospital' }, 404);

  const [notes, diagnoses, rx, labs, vitals, nursing, instructions, admissions, docs, discharges] = await Promise.all([
    db.query('SELECT * FROM clinical_notes WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
    db.query('SELECT * FROM diagnoses WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
    db.query('SELECT * FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
    db.query(
      `SELECT lr.*, r.result_summary, r.parameters_json, r.interpretation, r.reference_flag, r.verification_status, r.verified_at
       FROM lab_requests lr
       LEFT JOIN lab_results r ON r.lab_request_id = lr.id AND r.verification_status = 'verified'
       WHERE lr.patient_id = $1 ORDER BY lr.created_at DESC`,
      [patientId]
    ),
    db.query('SELECT * FROM vitals WHERE patient_id = $1 ORDER BY recorded_at DESC LIMIT 20', [patientId]),
    db.query(
      `SELECT nn.*, u.full_name AS nurse_name FROM nursing_notes nn JOIN users u ON u.id = nn.nurse_id WHERE nn.patient_id = $1 ORDER BY nn.recorded_at DESC LIMIT 20`,
      [patientId]
    ),
    db.query('SELECT * FROM doctor_instructions WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 20', [patientId]),
    db.query('SELECT * FROM admissions WHERE patient_id = $1 ORDER BY admitted_at DESC', [patientId]),
    db.query('SELECT id, category, title, source, mime_type, size_bytes, created_at FROM documents WHERE patient_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC', [patientId]),
    db.query('SELECT * FROM discharge_summaries WHERE patient_id = $1 ORDER BY created_at DESC', [patientId]),
  ]);

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'clinical.patient_chart_viewed',
    resourceType: 'patient',
    resourceId: patientId,
  });

  return c.json({
    patient: pRes.rows[0],
    clinicalNotes: notes.rows,
    diagnoses: diagnoses.rows,
    prescriptions: rx.rows,
    labOrders: labs.rows,
    vitals: vitals.rows,
    nursingNotes: nursing.rows,
    instructions: instructions.rows,
    admissions: admissions.rows,
    documents: docs.rows,
    dischargeSummaries: discharges.rows,
  });
});

// Add clinical note & optional diagnosis
doctorRoutes.post('/notes', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const doctorId = await resolveDoctorIdForUser(db, auth.userId);
  if (!doctorId) return c.json({ error: 'Doctor profile not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId) return c.json({ error: 'patientId is required' }, 400);

  const noteId = generateId('cn');
  await db.query(
    `INSERT INTO clinical_notes (id, hospital_id, patient_id, doctor_id, opd_visit_id, admission_id, note_type, subjective, objective, assessment, plan, instructions)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      noteId,
      auth.hospitalId,
      body.patientId,
      doctorId,
      body.opdVisitId || null,
      body.admissionId || null,
      body.noteType || 'consultation',
      body.subjective || '',
      body.objective || '',
      body.assessment || '',
      body.plan || '',
      body.instructions || '',
    ]
  );

  if (body.diagnosisTitle) {
    await db.query(
      `INSERT INTO diagnoses (id, hospital_id, patient_id, doctor_id, opd_visit_id, admission_id, icd_code, title, severity, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active')`,
      [generateId('dx'), auth.hospitalId, body.patientId, doctorId, body.opdVisitId || null, body.admissionId || null, body.icdCode || null, body.diagnosisTitle, body.severity || 'moderate']
    );
  }

  if (body.opdVisitId) {
    await db.query(`UPDATE opd_visits SET status = 'completed', completed_at = NOW() WHERE id = $1`, [body.opdVisitId]);
  }

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'clinical.note_created',
    resourceType: 'clinical_note',
    resourceId: noteId,
    metadata: { patientId: body.patientId },
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'clinical_note',
    entityId: noteId,
    action: 'created',
    patientId: body.patientId,
    admissionId: body.admissionId || null,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['doctor', 'nursing'],
    summary: `Clinical note added by ${auth.fullName}`,
  });

  const note = await db.query('SELECT * FROM clinical_notes WHERE id = $1', [noteId]);
  return c.json({ note: note.rows[0] }, 201);
});

// Create digital prescription -> workflow + patient notification + audit log
doctorRoutes.post('/prescriptions', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const doctorId = await resolveDoctorIdForUser(db, auth.userId);
  if (!doctorId) return c.json({ error: 'Doctor profile not found' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const items = Array.isArray(body.items) ? body.items : [];
  if (!body.patientId || items.length === 0) {
    return c.json({ error: 'patientId and at least one medication item are required' }, 400);
  }

  const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey) : null;
  if (idempotencyKey) {
    const existing = await db.query('SELECT * FROM prescriptions WHERE idempotency_key = $1', [idempotencyKey]);
    if (existing.rows[0]) return c.json({ prescription: existing.rows[0], deduplicated: true });
  }

  const patRes = await db.query('SELECT id, user_id, full_name, allergies_json FROM patients WHERE id = $1', [body.patientId]);
  const pat = patRes.rows[0];
  if (!pat) return c.json({ error: 'Patient not found' }, 404);

  const rxId = generateId('rx');
  const rxNumber = `${hospital.code}-RX-${Date.now().toString(36).toUpperCase()}`;

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO prescriptions (id, hospital_id, rx_number, patient_id, doctor_id, opd_visit_id, admission_id, diagnosis_summary, notes, status, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10)`,
      [rxId, auth.hospitalId, rxNumber, body.patientId, doctorId, body.opdVisitId || null, body.admissionId || null, body.diagnosisSummary || '', body.notes || '', idempotencyKey]
    );
    for (const item of items) {
      await tx.query(
        `INSERT INTO prescription_items (id, prescription_id, medication_name, dosage, frequency, duration, route, instructions)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [generateId('rxi'), rxId, String(item.medicationName), String(item.dosage), String(item.frequency), String(item.duration), String(item.route || 'oral'), String(item.instructions || '')]
      );
    }
  });

  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'prescription',
    patientId: body.patientId,
    visitOrAdmissionId: body.admissionId || body.opdVisitId || null,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'patient',
    assignedUserId: pat.user_id || null,
    summary: `Prescription ${rxNumber} issued (${items.length} medication${items.length > 1 ? 's' : ''})`,
    notifyTitle: `New Prescription ${rxNumber}`,
    notifyMessage: `${auth.fullName} issued a digital prescription with ${items.length} item(s).`,
    initialStatus: 'completed',
    idempotencyKey: `wf:rx:${rxId}`,
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'prescription',
    entityId: rxId,
    action: 'created',
    patientId: body.patientId,
    admissionId: body.admissionId || null,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['doctor', 'nursing', 'patient'],
    targetUserId: pat.user_id || null,
    summary: `Prescription ${rxNumber} issued`,
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'prescription.created',
    resourceType: 'prescription',
    resourceId: rxId,
    metadata: { rxNumber, patientId: body.patientId, itemCount: items.length },
  });

  const created = await db.query('SELECT * FROM prescriptions WHERE id = $1', [rxId]);
  const createdItems = await db.query('SELECT * FROM prescription_items WHERE prescription_id = $1', [rxId]);
  return c.json({ prescription: { ...created.rows[0], items: createdItems.rows } }, 201);
});

// Create lab request -> automatically appears in Lab portal & creates workflow
doctorRoutes.post('/lab-requests', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const doctorId = await resolveDoctorIdForUser(db, auth.userId);
  if (!doctorId) return c.json({ error: 'Doctor profile not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId || !body.testName) {
    return c.json({ error: 'patientId and testName are required' }, 400);
  }

  const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey) : null;
  if (idempotencyKey) {
    const dup = await db.query('SELECT * FROM lab_requests WHERE idempotency_key = $1', [idempotencyKey]);
    if (dup.rows[0]) return c.json({ labRequest: dup.rows[0], deduplicated: true });
  }

  const id = generateId('lab');
  const orderNumber = `${hospital.code}-LAB-${Date.now().toString(36).toUpperCase()}`;
  const priority = ['routine', 'urgent', 'stat'].includes(body.priority) ? body.priority : 'routine';

  await db.query(
    `INSERT INTO lab_requests (id, hospital_id, order_number, patient_id, doctor_id, opd_visit_id, admission_id, test_code, test_name, category, priority, clinical_notes, charge_amount, status, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'requested',$14)`,
    [
      id,
      auth.hospitalId,
      orderNumber,
      body.patientId,
      doctorId,
      body.opdVisitId || null,
      body.admissionId || null,
      String(body.testCode || 'LAB-GEN').toUpperCase(),
      String(body.testName),
      body.category || 'pathology',
      priority,
      body.clinicalNotes || '',
      Number(body.chargeAmount || 650),
      idempotencyKey,
    ]
  );

  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'laboratory',
    patientId: body.patientId,
    visitOrAdmissionId: body.admissionId || body.opdVisitId || null,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'laboratory',
    summary: `${priority.toUpperCase()} Lab Order ${orderNumber}: ${body.testName}`,
    severity: priority === 'stat' ? 'critical' : priority === 'urgent' ? 'warning' : 'info',
    notifyTitle: `${priority.toUpperCase()} Lab Request: ${body.testName}`,
    notifyMessage: `${auth.fullName} ordered ${body.testName} (${orderNumber}).`,
    idempotencyKey: `wf:lab:${id}`,
  });

  const created = await db.query('SELECT * FROM lab_requests WHERE id = $1', [id]);
  return c.json({ labRequest: created.rows[0] }, 201);
});

// Send doctor instruction to Nursing portal
doctorRoutes.post('/instructions', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const doctorId = await resolveDoctorIdForUser(db, auth.userId);
  if (!doctorId) return c.json({ error: 'Doctor profile not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId || !body.instruction) {
    return c.json({ error: 'patientId and instruction are required' }, 400);
  }
  const id = generateId('di');
  await db.query(
    `INSERT INTO doctor_instructions (id, hospital_id, patient_id, admission_id, doctor_id, instruction, priority, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')`,
    [id, auth.hospitalId, body.patientId, body.admissionId || null, doctorId, String(body.instruction), body.priority || 'normal']
  );

  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'nursing',
    patientId: body.patientId,
    visitOrAdmissionId: body.admissionId || null,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'nursing',
    summary: `Doctor instruction: ${String(body.instruction).slice(0, 120)}`,
    severity: body.priority === 'urgent' ? 'warning' : 'info',
    notifyTitle: 'New Doctor Instruction',
    notifyMessage: String(body.instruction),
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'doctor_instruction',
    entityId: id,
    action: 'created',
    patientId: body.patientId,
    admissionId: body.admissionId || null,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['nursing', 'doctor'],
    summary: `New doctor instruction: ${String(body.instruction).slice(0, 120)}`,
    payload: { priority: body.priority || 'normal' },
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'doctor.instruction_created',
    resourceType: 'doctor_instruction',
    resourceId: id,
    metadata: { patientId: body.patientId, admissionId: body.admissionId || null, priority: body.priority || 'normal' },
  });

  const res = await db.query('SELECT * FROM doctor_instructions WHERE id = $1', [id]);
  return c.json({ instruction: res.rows[0] }, 201);
});

// Internal referral
doctorRoutes.post('/referrals', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const doctorId = await resolveDoctorIdForUser(db, auth.userId);
  if (!doctorId) return c.json({ error: 'Doctor profile not found' }, 404);
  const body = await c.req.json().catch(() => ({}));
  const id = generateId('ref');
  await db.query(
    `INSERT INTO referrals (id, hospital_id, patient_id, from_doctor_id, to_department_id, to_doctor_id, reason, urgency, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending')`,
    [id, auth.hospitalId, body.patientId, doctorId, body.toDepartmentId || null, body.toDoctorId || null, body.reason || '', body.urgency || 'routine']
  );
  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'referral',
    patientId: body.patientId,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'doctor',
    summary: `Patient referred: ${body.reason || 'Specialist review'}`,
  });
  return c.json({ id, status: 'pending' }, 201);
});

// DISCHARGE WORKFLOW Step 1: Doctor initiates discharge & AI drafts summary (NEVER auto-approved!)
doctorRoutes.post('/admissions/:id/initiate-discharge', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const doctorId = await resolveDoctorIdForUser(db, auth.userId);
  if (!doctorId) return c.json({ error: 'Doctor profile not found' }, 404);
  const admissionId = c.req.param('id');

  const admRes = await db.query('SELECT * FROM admissions WHERE id = $1', [admissionId]);
  const adm = admRes.rows[0];
  if (!adm) return c.json({ error: 'Admission not found' }, 404);

  const [patRes, dxRes, rxRes, labRes, vitRes] = await Promise.all([
    db.query('SELECT full_name, hospital_patient_id, allergies_json, chronic_conditions_json FROM patients WHERE id = $1', [adm.patient_id]),
    db.query('SELECT icd_code, title FROM diagnoses WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 5', [adm.patient_id]),
    db.query('SELECT rx_number, diagnosis_summary FROM prescriptions WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 5', [adm.patient_id]),
    db.query(`SELECT test_name, status FROM lab_requests WHERE patient_id = $1 AND status = 'verified' ORDER BY updated_at DESC LIMIT 5`, [adm.patient_id]),
    db.query('SELECT temperature_c, bp_systolic, bp_diastolic, spo2, heart_rate FROM vitals WHERE patient_id = $1 ORDER BY recorded_at DESC LIMIT 1', [adm.patient_id]),
  ]);

  const pat = patRes.rows[0];
  const aiOut = await runHospitalAi({
    db,
    hospital,
    actorUserId: auth.userId,
    actorRole: auth.role,
    taskType: 'discharge_draft',
    patientId: adm.patient_id,
    systemPrompt:
      'Draft a concise hospital discharge summary JSON with keys: diagnosisAtDischarge, hospitalCourse, medicationsOnDischarge, followUpInstructions, summaryText. This is a DRAFT requiring authorized clinician review and signature.',
    userPrompt: JSON.stringify({
      admissionNumber: adm.admission_number,
      reason: adm.admission_reason,
      allergies: pat?.allergies_json,
      diagnoses: dxRes.rows,
      verifiedLabs: labRes.rows,
      prescriptions: rxRes.rows,
      latestVitals: vitRes.rows[0] || null,
    }),
    syntheticFallback: () => ({
      diagnosisAtDischarge: dxRes.rows.map((d: any) => d.title).join('; ') || adm.admission_reason || 'Stable post-observation',
      hospitalCourse: `Patient (${pat?.hospital_patient_id}) admitted for ${adm.admission_reason}. Monitored in ward; verified labs reviewed (${labRes.rows.length} completed). Latest vitals stable: ${vitRes.rows[0] ? `Temp ${vitRes.rows[0].temperature_c}C, BP ${vitRes.rows[0].bp_systolic}/${vitRes.rows[0].bp_diastolic}, SpO2 ${vitRes.rows[0].spo2}%` : 'recorded in chart'}. [AI DRAFT — REVIEW REQUIRED]`,
      medicationsOnDischarge: rxRes.rows.map((r: any) => `${r.rx_number}: ${r.diagnosis_summary}`).join(' | ') || 'Continue active chart medications after doctor review.',
      followUpInstructions: 'Follow up in OPD in 7 days or sooner if fever, breathlessness, or chest discomfort recurs. [VERIFY BEFORE SIGNING]',
      summaryText: `[AI-ASSISTED DRAFT — PENDING AUTHORIZED DOCTOR APPROVAL]\nAdmission: ${adm.admission_number}\nPatient: ${pat?.full_name} (${pat?.hospital_patient_id})\nReason: ${adm.admission_reason}\nAllergies: ${pat?.allergies_json || '[]'}\n\nCourse: Patient responded appropriately to inpatient management. Please verify all lab trends, final medications, and follow-up date before signing.`,
    }),
  });

  const dsId = generateId('ds');
  const draft = aiOut.result as any;
  await db.query(
    `INSERT INTO discharge_summaries
     (id, hospital_id, admission_id, patient_id, doctor_id, summary_text, diagnosis_at_discharge, hospital_course, medications_on_discharge, follow_up_instructions, ai_drafted, ai_model_used, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11,'pending_review')
     ON CONFLICT (admission_id) DO UPDATE SET
       summary_text = EXCLUDED.summary_text,
       diagnosis_at_discharge = EXCLUDED.diagnosis_at_discharge,
       hospital_course = EXCLUDED.hospital_course,
       medications_on_discharge = EXCLUDED.medications_on_discharge,
       follow_up_instructions = EXCLUDED.follow_up_instructions,
       ai_model_used = EXCLUDED.ai_model_used,
       status = 'pending_review',
       version = discharge_summaries.version + 1,
       updated_at = NOW()`,
    [
      dsId,
      auth.hospitalId,
      admissionId,
      adm.patient_id,
      doctorId,
      String(draft.summaryText || ''),
      String(draft.diagnosisAtDischarge || ''),
      String(draft.hospitalCourse || ''),
      String(draft.medicationsOnDischarge || ''),
      String(draft.followUpInstructions || ''),
      aiOut.model,
    ]
  );

  await db.query(
    `UPDATE admissions SET status = 'discharge_initiated', discharge_initiated_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [admissionId]
  );

  // Trigger billing workflow so billing starts preparing final bill while doctor reviews AI draft
  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'billing',
    patientId: adm.patient_id,
    visitOrAdmissionId: admissionId,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'billing',
    summary: `Discharge initiated for ${adm.admission_number}: prepare final bill`,
    notifyTitle: `Discharge Billing Required (${adm.admission_number})`,
    notifyMessage: `Doctor initiated discharge. Please collect pending charges and prepare final bill.`,
    idempotencyKey: `wf:discharge-bill:${admissionId}`,
  });

  const dsRes = await db.query('SELECT * FROM discharge_summaries WHERE admission_id = $1', [admissionId]);
  return c.json({
    dischargeSummary: dsRes.rows[0],
    aiMode: aiOut.mode,
    aiModel: aiOut.model,
    disclaimer: aiOut.disclaimer,
  });
});

// DISCHARGE WORKFLOW Step 2: Authorized clinician reviews, edits & signs final summary
doctorRoutes.post('/discharge-summaries/:id/approve', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  const existing = await db.query('SELECT * FROM discharge_summaries WHERE id = $1', [id]);
  const ds = existing.rows[0];
  if (!ds) return c.json({ error: 'Discharge summary not found' }, 404);

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE discharge_summaries
       SET summary_text = COALESCE($1, summary_text),
           diagnosis_at_discharge = COALESCE($2, diagnosis_at_discharge),
           hospital_course = COALESCE($3, hospital_course),
           medications_on_discharge = COALESCE($4, medications_on_discharge),
           follow_up_instructions = COALESCE($5, follow_up_instructions),
           status = 'approved',
           approved_by = $6,
           approved_at = NOW(),
           version = version + 1,
           updated_at = NOW()
       WHERE id = $7`,
      [
        body.summaryText ?? null,
        body.diagnosisAtDischarge ?? null,
        body.hospitalCourse ?? null,
        body.medicationsOnDischarge ?? null,
        body.followUpInstructions ?? null,
        auth.userId,
        id,
      ]
    );
    await tx.query(
      `UPDATE admissions SET status = 'doctor_approved', version = version + 1, updated_at = NOW() WHERE id = $1`,
      [ds.admission_id]
    );
  });

  const patRes = await db.query<{ user_id: string | null }>('SELECT user_id FROM patients WHERE id = $1', [ds.patient_id]);
  if (patRes.rows[0]?.user_id) {
    await createNotification(db, {
      hospitalId: auth.hospitalId,
      recipientUserId: patRes.rows[0].user_id,
      patientId: ds.patient_id,
      title: 'Discharge Summary Approved',
      message: `${auth.fullName} signed your final discharge summary. It is now available in your portal.`,
      category: 'discharge',
      severity: 'success',
    });
  }

  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'insurance',
    patientId: ds.patient_id,
    visitOrAdmissionId: ds.admission_id,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'insurance',
    summary: `Doctor approved discharge summary for admission ${ds.admission_id}; ready for claim packet check`,
    notifyTitle: 'Discharge Summary Ready for Insurance',
    notifyMessage: 'Approved discharge summary attached to discharge workflow.',
    idempotencyKey: `wf:ds-ins:${ds.admission_id}`,
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'discharge.clinician_approved',
    resourceType: 'discharge_summary',
    resourceId: id,
    metadata: { admissionId: ds.admission_id, signedBy: auth.fullName },
  });

  const updated = await db.query('SELECT * FROM discharge_summaries WHERE id = $1', [id]);
  return c.json({ dischargeSummary: updated.rows[0] });
});
