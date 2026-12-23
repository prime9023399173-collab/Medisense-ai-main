import { Hono } from 'hono';
import { requireAuth, requireRoles, type AppVariables } from '../security/middleware.js';
import { generateId, hashPassword } from '../security/crypto.js';
import { tenantManager } from '../db/tenant-manager.js';
import { createWorkflow } from '../services/workflow.service.js';
import { recordAudit } from '../services/audit.service.js';

export const receptionRoutes = new Hono<{ Variables: AppVariables }>();
receptionRoutes.use('*', requireAuth, requireRoles('reception', 'admin'));

receptionRoutes.get('/overview', async (c) => {
  const db = c.get('db');
  const today = new Date().toISOString().slice(0, 10);
  // Reception sees demographics & scheduling ONLY — NO confidential clinical notes/diagnoses!
  const [patients, appointments, queue, doctors, beds, wards] = await Promise.all([
    db.query(
      `SELECT id, hospital_patient_id, full_name, dob, gender, phone, email, blood_group, identity_verified, created_at
       FROM patients WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 50`
    ),
    db.query(
      `SELECT a.*, p.full_name AS patient_name, p.hospital_patient_id, u.full_name AS doctor_name, dep.name AS department_name
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       JOIN doctors d ON d.id = a.doctor_id
       JOIN users u ON u.id = d.user_id
       LEFT JOIN departments dep ON dep.id = a.department_id
       ORDER BY a.appointment_date DESC, a.slot_time ASC LIMIT 50`
    ),
    db.query(
      `SELECT v.*, p.full_name AS patient_name, p.hospital_patient_id, u.full_name AS doctor_name
       FROM opd_visits v
       JOIN patients p ON p.id = v.patient_id
       JOIN doctors d ON d.id = v.doctor_id
       JOIN users u ON u.id = d.user_id
       ORDER BY v.visit_date DESC LIMIT 30`
    ),
    db.query(
      `SELECT d.id, d.doctor_code, u.full_name, d.specialization, d.consultation_fee, d.is_available, d.department_id, dep.name AS department_name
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
  ]);

  return c.json({
    today,
    patients: patients.rows,
    appointments: appointments.rows,
    queue: queue.rows,
    doctors: doctors.rows,
    beds: beds.rows,
    wards: wards.rows,
  });
});

// Patient search for returning patient verification (prevents duplicate registration!)
receptionRoutes.get('/patients/search', async (c) => {
  const db = c.get('db');
  const q = String(c.req.query('q') || '').trim();
  if (!q) return c.json({ patients: [] });
  const pattern = `%${q.toLowerCase()}%`;
  const res = await db.query(
    `SELECT id, hospital_patient_id, full_name, dob, gender, phone, email, identity_verified
     FROM patients
     WHERE deleted_at IS NULL
       AND (LOWER(full_name) LIKE $1 OR LOWER(phone) LIKE $1 OR LOWER(hospital_patient_id) LIKE $1)
     LIMIT 20`,
    [pattern]
  );
  return c.json({ patients: res.rows });
});

// Register new patient with duplicate prevention & unique hospital-specific Patient ID
receptionRoutes.post('/patients', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));

  const fullName = String(body.fullName || '').trim();
  const phone = String(body.phone || '').trim();
  if (!fullName || !phone) {
    return c.json({ error: 'Full name and phone number are required' }, 400);
  }

  // Duplicate prevention: phone + name or phone + dob
  const dupRes = await db.query(
    `SELECT id, hospital_patient_id, full_name, dob, phone FROM patients
     WHERE deleted_at IS NULL AND phone = $1 AND (LOWER(full_name) = LOWER($2) OR ($3::text IS NOT NULL AND dob::text = $3))`,
    [phone, fullName, body.dob || null]
  );
  if (dupRes.rows[0] && !body.confirmDistinctPerson) {
    return c.json(
      {
        error: 'Possible duplicate patient detected. Verify existing hospital record before creating a new ID.',
        duplicate: true,
        existingPatient: dupRes.rows[0],
      },
      409
    );
  }

  const countRes = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM patients');
  const seq = String(Number(countRes.rows[0]?.count || 0) + 1).padStart(4, '0');
  const year = new Date().getFullYear();
  const hospitalPatientId = `${hospital.code}-PT-${year}-${seq}-${Math.floor(Math.random() * 90 + 10)}`;
  const patientId = generateId('pat');

  let userId: string | null = null;
  if (body.email) {
    const email = String(body.email).trim().toLowerCase();
    const existUser = await db.query('SELECT id FROM users WHERE LOWER(email) = $1', [email]);
    if (!existUser.rows[0]) {
      userId = generateId('usr');
      const initialPassword = String(body.initialPassword || 'Patient@123');
      await db.query(
        `INSERT INTO users (id, hospital_id, email, phone, password_hash, full_name, role, status)
         VALUES ($1,$2,$3,$4,$5,$6,'patient','active')`,
        [userId, auth.hospitalId, email, phone, hashPassword(initialPassword), fullName]
      );
      const reg = await tenantManager.getRegistryDb();
      await reg.query(
        `INSERT INTO user_directory (id, email, phone, hospital_id, user_id_in_tenant, role, status)
         VALUES ($1,$2,$3,$4,$5,'patient','active') ON CONFLICT (email, hospital_id) DO NOTHING`,
        [generateId('udir'), email, phone, auth.hospitalId, userId]
      );
    }
  }

  await db.query(
    `INSERT INTO patients
     (id, hospital_id, user_id, hospital_patient_id, full_name, dob, gender, blood_group, phone, email, address,
      emergency_contact_name, emergency_contact_phone, emergency_contact_relation, identity_verified, version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,1)`,
    [
      patientId,
      auth.hospitalId,
      userId,
      hospitalPatientId,
      fullName,
      body.dob || null,
      body.gender || null,
      body.bloodGroup || null,
      phone,
      body.email ? String(body.email).trim().toLowerCase() : null,
      body.address || null,
      body.emergencyContactName || null,
      body.emergencyContactPhone || null,
      body.emergencyContactRelation || null,
      Boolean(body.identityVerified),
    ]
  );

  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'registration',
    patientId,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'doctor',
    summary: `New patient registered: ${fullName} (${hospitalPatientId})`,
    notifyTitle: 'New Patient Registered',
    notifyMessage: `${fullName} assigned ID ${hospitalPatientId} and ready for scheduling.`,
    initialStatus: 'completed',
    idempotencyKey: `reg:${patientId}`,
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'patient.registered',
    resourceType: 'patient',
    resourceId: patientId,
    metadata: { hospitalPatientId },
  });

  const created = await db.query(
    'SELECT id, hospital_patient_id, full_name, dob, gender, blood_group, phone, email, identity_verified, created_at FROM patients WHERE id = $1',
    [patientId]
  );
  return c.json({ patient: created.rows[0] }, 201);
});

// Create appointment + generate OPD token
receptionRoutes.post('/appointments', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  const patientId = String(body.patientId || '');
  const doctorId = String(body.doctorId || '');
  const appointmentDate = String(body.appointmentDate || new Date().toISOString().slice(0, 10));
  const slotTime = String(body.slotTime || '10:00');
  const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey) : null;

  if (!patientId || !doctorId) return c.json({ error: 'Patient and doctor are required' }, 400);

  if (idempotencyKey) {
    const dup = await db.query('SELECT * FROM appointments WHERE idempotency_key = $1', [idempotencyKey]);
    if (dup.rows[0]) return c.json({ appointment: dup.rows[0], deduplicated: true });
  }

  const docRes = await db.query('SELECT department_id FROM doctors WHERE id = $1', [doctorId]);
  if (!docRes.rows[0]) return c.json({ error: 'Doctor not found' }, 404);

  const qCount = await db.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM appointments WHERE appointment_date = $1',
    [appointmentDate]
  );
  const tokenNumber = `OPD-${String(Number(qCount.rows[0]?.count || 0) + 1).padStart(3, '0')}`;
  const id = generateId('apt');

  await db.query(
    `INSERT INTO appointments (id, hospital_id, patient_id, doctor_id, department_id, appointment_date, slot_time, token_number, visit_type, reason, status, created_by, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'scheduled',$11,$12)`,
    [
      id,
      auth.hospitalId,
      patientId,
      doctorId,
      docRes.rows[0].department_id,
      appointmentDate,
      slotTime,
      tokenNumber,
      body.visitType || 'opd',
      body.reason || 'General consultation',
      auth.userId,
      idempotencyKey,
    ]
  );

  const created = await db.query('SELECT * FROM appointments WHERE id = $1', [id]);
  return c.json({ appointment: created.rows[0], tokenNumber }, 201);
});

// Check-in appointment -> creates live OPD queue entry
receptionRoutes.post('/appointments/:id/checkin', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const id = c.req.param('id');

  const aptRes = await db.query('SELECT * FROM appointments WHERE id = $1', [id]);
  const apt = aptRes.rows[0];
  if (!apt) return c.json({ error: 'Appointment not found' }, 404);

  const visitId = generateId('opd');
  const visitNumber = `${hospital.code}-OPD-${Date.now().toString(36).toUpperCase()}`;

  await db.transaction(async (tx) => {
    await tx.query(`UPDATE appointments SET status = 'checked_in', checked_in_at = NOW(), updated_at = NOW() WHERE id = $1`, [id]);
    await tx.query(
      `INSERT INTO opd_visits (id, hospital_id, visit_number, patient_id, doctor_id, department_id, appointment_id, token_number, chief_complaint, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'waiting')`,
      [visitId, auth.hospitalId, visitNumber, apt.patient_id, apt.doctor_id, apt.department_id, id, apt.token_number, apt.reason]
    );
  });

  const docUser = await db.query<{ user_id: string }>('SELECT user_id FROM doctors WHERE id = $1', [apt.doctor_id]);
  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'registration',
    patientId: apt.patient_id,
    visitOrAdmissionId: visitId,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'doctor',
    assignedUserId: docUser.rows[0]?.user_id || null,
    summary: `Patient checked in (Token ${apt.token_number})`,
    notifyTitle: `OPD Token ${apt.token_number} Waiting`,
    notifyMessage: `Patient checked in for consultation.`,
  });

  return c.json({ success: true, visitId, visitNumber, tokenNumber: apt.token_number });
});

// Admission coordination (assign bed atomically)
receptionRoutes.post('/admissions', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));
  const { patientId, doctorId, bedId, reason } = body;
  if (!patientId || !doctorId || !bedId) {
    return c.json({ error: 'patientId, doctorId, and bedId are required' }, 400);
  }

  const bedRes = await db.query('SELECT * FROM beds WHERE id = $1', [bedId]);
  const bed = bedRes.rows[0];
  if (!bed || bed.status !== 'available') {
    return c.json({ error: 'Selected bed is not available' }, 409);
  }

  const docRes = await db.query('SELECT department_id, user_id FROM doctors WHERE id = $1', [doctorId]);
  if (!docRes.rows[0]) return c.json({ error: 'Doctor not found' }, 404);

  const admissionId = generateId('adm');
  const admissionNumber = `${hospital.code}-IPD-${Date.now().toString(36).toUpperCase()}`;

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO admissions (id, hospital_id, admission_number, patient_id, admitting_doctor_id, department_id, ward_id, bed_id, admission_reason, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'admitted')`,
      [admissionId, auth.hospitalId, admissionNumber, patientId, doctorId, docRes.rows[0].department_id, bed.ward_id, bedId, reason || 'IPD Observation']
    );
    await tx.query(`UPDATE beds SET status = 'occupied', current_admission_id = $1, updated_at = NOW() WHERE id = $2`, [admissionId, bedId]);
  });

  await createWorkflow(db, {
    hospitalId: auth.hospitalId,
    workflowType: 'nursing',
    patientId,
    visitOrAdmissionId: admissionId,
    requestedBy: auth.userId,
    actorRole: auth.role,
    assignedRole: 'nursing',
    summary: `New IPD admission ${admissionNumber} assigned to bed ${bed.bed_number}`,
    notifyTitle: `Bed Assigned: ${bed.bed_number}`,
    notifyMessage: `Admission ${admissionNumber} ready for nursing intake and baseline vitals.`,
  });

  const adm = await db.query('SELECT * FROM admissions WHERE id = $1', [admissionId]);
  return c.json({ admission: adm.rows[0] }, 201);
});
