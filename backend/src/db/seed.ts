import { tenantManager } from './tenant-manager.js';
import { migrateAllHospitals, migrateHospital, migrateRegistry } from './migrator.js';
import { generateId, hashPassword } from '../security/crypto.js';
import { storageService } from '../security/storage.js';
import { seedBaseRbac } from '../services/backup.service.js';
import { recordAudit } from '../services/audit.service.js';

export const DEMO_PASSWORD = 'Demo@123';

export async function seedIfEmpty(force = false): Promise<{ seeded: boolean; message: string }> {
  await migrateRegistry();
  const reg = await tenantManager.getRegistryDb();

  if (!force) {
    const existing = await reg.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM hospitals');
    if (Number(existing.rows[0]?.count || 0) > 0) {
      await migrateAllHospitals();
      // Ensure migration 002 defaults exist on previously seeded hospitals
      const all = await tenantManager.listAllHospitals();
      for (const h of all) {
        if (h.status === 'offboarded') continue;
        const hdb = await tenantManager.getHospitalDb(h.id);
        await ensureDailyRecordDefaults(hdb, h.id);
      }
      return { seeded: false, message: 'Databases already seeded; migrations verified.' };
    }
  }

  // Register two COMPLETELY SEPARATE hospitals (each gets its own PostgreSQL DB + storage vault)
  const hospitals = [
    {
      id: 'hosp_sunrise',
      code: 'SUN',
      name: 'Sunrise Multispeciality Hospital',
      city: 'Pune',
      state: 'Maharashtra',
      phone: '+91-20-5550-1000',
      email: 'admin@sunrise-hospital.demo',
      address: '42 Koregaon Park Road, Pune 411001',
      license_number: 'MH-HMS-2026-SUN-01',
      hms_mode: 'standalone',
      db_name: 'medisense_hosp_sunrise_db',
      storage_namespace: 'hosp_sunrise_vault',
    },
    {
      id: 'hosp_apex',
      code: 'APX',
      name: 'Apex Care Medical Center',
      city: 'Bengaluru',
      state: 'Karnataka',
      phone: '+91-80-5550-2000',
      email: 'admin@apex-care.demo',
      address: '18 Indiranagar 100 Feet Road, Bengaluru 560038',
      license_number: 'KA-HMS-2026-APX-02',
      hms_mode: 'integrated',
      db_name: 'medisense_hosp_apex_db',
      storage_namespace: 'hosp_apex_vault',
    },
  ];

  for (const h of hospitals) {
    await reg.query(
      `INSERT INTO hospitals
       (id, code, name, city, state, country, phone, email, address, license_number, hms_mode, status, db_name, storage_namespace, is_demo)
       VALUES ($1,$2,$3,$4,$5,'India',$6,$7,$8,$9,$10,'active',$11,$12,TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [h.id, h.code, h.name, h.city, h.state, h.phone, h.email, h.address, h.license_number, h.hms_mode, h.db_name, h.storage_namespace]
    );
    tenantManager.invalidateHospitalCache(h.id);
    await migrateHospital(h.id);
  }

  await seedSunriseHospital();
  await seedApexHospital();

  return { seeded: true, message: 'Seeded 2 strictly isolated demo hospitals (Sunrise & Apex) with full synthetic data.' };
}

async function registerDirectory(email: string, phone: string, hospitalId: string, userId: string, role: string) {
  const reg = await tenantManager.getRegistryDb();
  await reg.query(
    `INSERT INTO user_directory (id, email, phone, hospital_id, user_id_in_tenant, role, status)
     VALUES ($1,$2,$3,$4,$5,$6,'active')
     ON CONFLICT (email, hospital_id) DO NOTHING`,
    [generateId('udir'), email.toLowerCase(), phone, hospitalId, userId, role]
  );
}

async function seedSunriseHospital() {
  const hid = 'hosp_sunrise';
  const db = await tenantManager.getHospitalDb(hid);
  const existingUsers = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
  if (Number(existingUsers.rows[0]?.count || 0) > 0) return;

  await seedBaseRbac(db);
  const pw = hashPassword(DEMO_PASSWORD);

  // Departments
  const depts = [
    ['dept_gen', 'GEN', 'General Medicine', 'OPD & IPD internal medicine'],
    ['dept_card', 'CARD', 'Cardiology', 'Heart & vascular diagnostics and care'],
    ['dept_ortho', 'ORTHO', 'Orthopaedics', 'Bone, joint, and trauma care'],
    ['dept_lab', 'LAB', 'Pathology & Lab', 'Clinical biochemistry, hematology, microbiology'],
    ['dept_admin', 'ADM', 'Administration', 'Hospital operations, billing, and TPA'],
  ];
  for (const [id, code, name, desc] of depts) {
    await db.query(
      'INSERT INTO departments (id, code, name, description) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING',
      [id, code, name, desc]
    );
  }

  // Users for ALL 8 portals
  const accounts = [
    { id: 'usr_sun_admin', email: 'admin@sunrise.demo', phone: '+919820000001', name: 'Vikram Deshmukh', role: 'admin', dept: 'dept_admin' },
    { id: 'usr_sun_doc1', email: 'doctor@sunrise.demo', phone: '+919820000002', name: 'Dr. Ananya Kulkarni', role: 'doctor', dept: 'dept_gen' },
    { id: 'usr_sun_doc2', email: 'cardiologist@sunrise.demo', phone: '+919820000003', name: 'Dr. Rohan Mehta', role: 'doctor', dept: 'dept_card' },
    { id: 'usr_sun_rec', email: 'reception@sunrise.demo', phone: '+919820000004', name: 'Sneha Joshi', role: 'reception', dept: 'dept_admin' },
    { id: 'usr_sun_lab', email: 'lab@sunrise.demo', phone: '+919820000005', name: 'Arjun Nair', role: 'laboratory', dept: 'dept_lab' },
    { id: 'usr_sun_nur', email: 'nursing@sunrise.demo', phone: '+919820000006', name: 'Sister Meera Iyer', role: 'nursing', dept: 'dept_gen' },
    { id: 'usr_sun_bil', email: 'billing@sunrise.demo', phone: '+919820000007', name: 'Karan Shah', role: 'billing', dept: 'dept_admin' },
    { id: 'usr_sun_ins', email: 'insurance@sunrise.demo', phone: '+919820000008', name: 'Priya Menon', role: 'insurance', dept: 'dept_admin' },
    { id: 'usr_sun_pat1', email: 'patient@sunrise.demo', phone: '+919811100001', name: 'Aarav Sharma', role: 'patient', dept: null },
    { id: 'usr_sun_pat2', email: 'diya.patel@sunrise.demo', phone: '+919811100002', name: 'Diya Patel', role: 'patient', dept: null },
  ];

  for (const a of accounts) {
    await db.query(
      `INSERT INTO users (id, hospital_id, email, phone, password_hash, full_name, role, department_id, status, is_demo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',TRUE)`,
      [a.id, hid, a.email, a.phone, pw, a.name, a.role, a.dept]
    );
    await registerDirectory(a.email, a.phone, hid, a.id, a.role);
  }

  // Doctors & Staff
  await db.query(
    `INSERT INTO doctors (id, user_id, doctor_code, department_id, specialization, qualification, registration_number, consultation_fee, is_available)
     VALUES
       ('doc_sun_1', 'usr_sun_doc1', 'SUN-DOC-101', 'dept_gen', 'Internal Medicine', 'MBBS, MD', 'MMC-2016-4412', 700, TRUE),
       ('doc_sun_2', 'usr_sun_doc2', 'SUN-DOC-102', 'dept_card', 'Interventional Cardiology', 'MBBS, MD, DM', 'MMC-2014-8821', 1200, TRUE)`
  );
  await db.query(
    `INSERT INTO staff (id, user_id, employee_code, department_id, designation, shift, phone, joined_at)
     VALUES
       ('stf_sun_1', 'usr_sun_admin', 'SUN-EMP-001', 'dept_admin', 'Hospital Operations Director', 'day', '+919820000001', '2022-01-10'),
       ('stf_sun_2', 'usr_sun_rec', 'SUN-EMP-002', 'dept_admin', 'Front Desk Coordinator', 'day', '+919820000004', '2023-03-14'),
       ('stf_sun_3', 'usr_sun_lab', 'SUN-EMP-003', 'dept_lab', 'Senior Lab Pathologist', 'day', '+919820000005', '2021-08-22'),
       ('stf_sun_4', 'usr_sun_nur', 'SUN-EMP-004', 'dept_gen', 'Head Ward Nurse', 'day', '+919820000006', '2020-11-01'),
       ('stf_sun_5', 'usr_sun_bil', 'SUN-EMP-005', 'dept_admin', 'Billing Officer', 'day', '+919820000007', '2023-07-19'),
       ('stf_sun_6', 'usr_sun_ins', 'SUN-EMP-006', 'dept_admin', 'Insurance / TPA Specialist', 'day', '+919820000008', '2022-05-03')`
  );

  // Wards & Beds
  await db.query(
    `INSERT INTO wards (id, code, name, department_id, ward_type, floor, daily_rate)
     VALUES
       ('ward_sun_gen', 'GEN-A', 'General Ward A', 'dept_gen', 'general', '2nd Floor', 2500),
       ('ward_sun_icu', 'ICU-1', 'Cardiac ICU', 'dept_card', 'icu', '3rd Floor', 9500),
       ('ward_sun_pvt', 'PVT-B', 'Private Deluxe Suites', 'dept_gen', 'private', '4th Floor', 6000)`
  );
  await db.query(
    `INSERT INTO beds (id, ward_id, bed_number, status, current_admission_id)
     VALUES
       ('bed_sun_1', 'ward_sun_gen', 'GEN-A-101', 'occupied', 'adm_sun_1'),
       ('bed_sun_2', 'ward_sun_gen', 'GEN-A-102', 'available', NULL),
       ('bed_sun_3', 'ward_sun_gen', 'GEN-A-103', 'cleaning', NULL),
       ('bed_sun_4', 'ward_sun_icu', 'ICU-1-01', 'occupied', 'adm_sun_2'),
       ('bed_sun_5', 'ward_sun_icu', 'ICU-1-02', 'available', NULL),
       ('bed_sun_6', 'ward_sun_pvt', 'PVT-B-401', 'available', NULL)`
  );

  // Patients (DEMO DATA)
  await db.query(
    `INSERT INTO patients
     (id, hospital_id, user_id, hospital_patient_id, full_name, dob, gender, blood_group, phone, email, address, emergency_contact_name, emergency_contact_phone, emergency_contact_relation, allergies_json, chronic_conditions_json, medical_history_summary, identity_verified, version, is_demo)
     VALUES
       ('pat_sun_1', $1, 'usr_sun_pat1', 'SUN-PT-2026-0001', 'Aarav Sharma', '1990-05-14', 'Male', 'O+', '+919811100001', 'patient@sunrise.demo', '12 Baner Road, Pune', 'Neha Sharma', '+919811100099', 'Spouse', '["Penicillin"]', '["Mild Asthma"]', '[DEMO DATA] History of seasonal asthma; admitted for acute febrile illness observation.', TRUE, 3, TRUE),
       ('pat_sun_2', $1, 'usr_sun_pat2', 'SUN-PT-2026-0002', 'Diya Patel', '1978-11-02', 'Female', 'A+', '+919811100002', 'diya.patel@sunrise.demo', '77 Aundh West, Pune', 'Suresh Patel', '+919811100088', 'Brother', '["Sulfa drugs"]', '["Type 2 Diabetes","Hypertension"]', '[DEMO DATA] Managed Type 2 DM & HTN; cardiac evaluation and observation.', TRUE, 2, TRUE),
       ('pat_sun_3', $1, NULL, 'SUN-PT-2026-0003', 'Kabir Verma', '1985-08-21', 'Male', 'B+', '+919811100003', 'kabir.verma@example.demo', '5 Viman Nagar, Pune', 'Ritu Verma', '+919811100077', 'Mother', '[]', '[]', '[DEMO DATA] Returning OPD patient for seasonal checkup.', TRUE, 1, TRUE)`,
    [hid]
  );

  // Appointments & OPD Visits
  const today = new Date().toISOString().slice(0, 10);
  await db.query(
    `INSERT INTO appointments (id, hospital_id, patient_id, doctor_id, department_id, appointment_date, slot_time, token_number, visit_type, reason, status, created_by)
     VALUES
       ('apt_sun_1', $1, 'pat_sun_3', 'doc_sun_1', 'dept_gen', $2, '10:30', 'OPD-012', 'opd', 'Persistent cough and fatigue', 'checked_in', 'usr_sun_rec'),
       ('apt_sun_2', $1, 'pat_sun_1', 'doc_sun_1', 'dept_gen', $2, '11:15', 'OPD-013', 'followup', 'Post-fever follow up review', 'scheduled', 'usr_sun_rec')`,
    [hid, today]
  );
  await db.query(
    `INSERT INTO opd_visits (id, hospital_id, visit_number, patient_id, doctor_id, department_id, appointment_id, token_number, chief_complaint, status)
     VALUES
       ('opd_sun_1', $1, 'SUN-OPD-2026-001', 'pat_sun_3', 'doc_sun_1', 'dept_gen', 'apt_sun_1', 'OPD-012', 'Cough x 4 days, mild throat irritation', 'waiting')`,
    [hid]
  );

  // Active IPD Admissions
  await db.query(
    `INSERT INTO admissions (id, hospital_id, admission_number, patient_id, admitting_doctor_id, department_id, ward_id, bed_id, admission_reason, status, discharge_checklist_json, admitted_at)
     VALUES
       ('adm_sun_1', $1, 'SUN-IPD-2026-101', 'pat_sun_1', 'doc_sun_1', 'dept_gen', 'ward_sun_gen', 'bed_sun_1', 'Acute febrile illness with dehydration', 'admitted', '{"vitalsStable":true,"medsReconciled":false,"patientCounselled":false,"ivsRemoved":false}', NOW() - INTERVAL '2 days'),
       ('adm_sun_2', $1, 'SUN-IPD-2026-102', 'pat_sun_2', 'doc_sun_2', 'dept_card', 'ward_sun_icu', 'bed_sun_4', 'Elevated troponin observation & BP stabilization', 'admitted', '{"vitalsStable":false,"medsReconciled":false,"patientCounselled":false,"ivsRemoved":false}', NOW() - INTERVAL '1 day')`,
    [hid]
  );

  // Clinical Note & Diagnosis
  await db.query(
    `INSERT INTO clinical_notes (id, hospital_id, patient_id, doctor_id, admission_id, note_type, subjective, objective, assessment, plan, instructions)
     VALUES
       ('cn_sun_1', $1, 'pat_sun_1', 'doc_sun_1', 'adm_sun_1', 'progress',
        'Patient reports defervescence and improved appetite over last 24 hours.',
        'Temp 37.1C, BP 118/76 mmHg, SpO2 98% RA, HR 78 bpm.',
        'Resolving acute febrile illness; Penicillin allergy noted.',
        'Continue oral hydration and antipyretic PRN. Review verified CBC before discharge.',
        'Monitor vitals every 4 hours; maintain strict fluid intake chart.')`,
    [hid]
  );
  await db.query(
    `INSERT INTO diagnoses (id, hospital_id, patient_id, doctor_id, admission_id, icd_code, title, severity, status)
     VALUES
       ('dx_sun_1', $1, 'pat_sun_1', 'doc_sun_1', 'adm_sun_1', 'R50.9', 'Acute febrile illness, resolving (DEMO)', 'moderate', 'active'),
       ('dx_sun_2', $1, 'pat_sun_2', 'doc_sun_2', 'adm_sun_2', 'I10', 'Uncontrolled essential hypertension (DEMO)', 'high', 'active')`,
    [hid]
  );

  // Prescriptions
  await db.query(
    `INSERT INTO prescriptions (id, hospital_id, rx_number, patient_id, doctor_id, admission_id, diagnosis_summary, notes, status)
     VALUES
       ('rx_sun_1', $1, 'SUN-RX-2026-0001', 'pat_sun_1', 'doc_sun_1', 'adm_sun_1', 'Acute febrile illness (Penicillin-allergic)', 'Avoid all beta-lactam antibiotics. Hydration encouraged.', 'active')`,
    [hid]
  );
  await db.query(
    `INSERT INTO prescription_items (id, prescription_id, medication_name, dosage, frequency, duration, route, instructions)
     VALUES
       ('rxi_sun_1', 'rx_sun_1', 'Paracetamol', '650 mg', 'TDS PRN', '5 days', 'oral', 'Take after meals for fever > 38C'),
       ('rxi_sun_2', 'rx_sun_1', 'ORS Electrolyte Solution', '200 ml', 'QID', '3 days', 'oral', 'Sip slowly throughout the day')`
  );

  // Encrypted private sample documents
  const doc1Buf = Buffer.from(
    'MEDISENSE AI [DEMO DATA]\nHospital: Sunrise Multispeciality Hospital\nPatient: Aarav Sharma (SUN-PT-2026-0001)\nReport: Complete Blood Count (CBC)\nWBC: 7.4 x10^9/L (Normal)\nHemoglobin: 14.2 g/dL (Normal)\nPlatelets: 245 x10^9/L (Normal)\nVerified by: Arjun Nair (Lab)\n',
    'utf8'
  );
  const stored1 = storageService.saveEncrypted('hosp_sunrise_vault', 'CBC_Aarav_Sharma_DEMO.txt', doc1Buf);
  await db.query(
    `INSERT INTO documents (id, hospital_id, patient_id, admission_id, category, title, original_filename, mime_type, size_bytes, storage_key, sha256_hash, source, uploaded_by, visibility, ai_classification, ai_summary)
     VALUES ('doc_file_sun_1', $1, 'pat_sun_1', 'adm_sun_1', 'lab_report', 'CBC Panel Report (Verified)', 'CBC_Aarav_Sharma_DEMO.txt', 'text/plain', $2, $3, $4, 'Sunrise Lab', 'usr_sun_lab', 'patient_visible', 'investigation_report', 'Normal WBC, hemoglobin, and platelet counts.')`,
    [hid, stored1.sizeBytes, stored1.storageKey, stored1.sha256Hash]
  );

  const policyBuf = Buffer.from(
    'MEDISENSE AI [DEMO DATA]\nHealth Shield Policy Certificate\nInsurer: StarCare Health Insurance (Synthetic)\nPolicy No: SH-2026-998812\nInsured: Aarav Sharma\nSum Insured: INR 500000\nValid: 2026-01-01 to 2026-12-31\n',
    'utf8'
  );
  const storedPol = storageService.saveEncrypted('hosp_sunrise_vault', 'Policy_SH-2026-998812_DEMO.txt', policyBuf);
  await db.query(
    `INSERT INTO documents (id, hospital_id, patient_id, admission_id, category, title, original_filename, mime_type, size_bytes, storage_key, sha256_hash, source, uploaded_by, visibility, ai_classification, ai_summary)
     VALUES ('doc_file_sun_2', $1, 'pat_sun_1', NULL, 'insurance_policy', 'StarCare Policy SH-2026-998812', 'Policy_SH-2026-998812_DEMO.txt', 'text/plain', $2, $3, $4, 'Patient Upload', 'usr_sun_pat1', 'authorized', 'insurance_policy', 'Active health policy with INR 5,00,000 sum insured.')`,
    [hid, storedPol.sizeBytes, storedPol.storageKey, storedPol.sha256Hash]
  );

  // Lab Requests (one verified, one pending for interactive demo!)
  await db.query(
    `INSERT INTO lab_requests (id, hospital_id, order_number, patient_id, doctor_id, admission_id, test_code, test_name, category, priority, clinical_notes, charge_amount, status)
     VALUES
       ('lab_sun_1', $1, 'SUN-LAB-2026-001', 'pat_sun_1', 'doc_sun_1', 'adm_sun_1', 'CBC', 'Complete Blood Count', 'hematology', 'routine', 'Evaluate fever trend', 450, 'verified'),
       ('lab_sun_2', $1, 'SUN-LAB-2026-002', 'pat_sun_2', 'doc_sun_2', 'adm_sun_2', 'TROP-I', 'High-Sensitivity Troponin I', 'cardiology', 'stat', 'Rule out acute myocardial injury', 1400, 'requested')`,
    [hid]
  );
  await db.query(
    `INSERT INTO lab_samples (id, lab_request_id, sample_barcode, sample_type, collected_by, status)
     VALUES ('smp_sun_1', 'lab_sun_1', 'BC-SUN-0001', 'Whole Blood (EDTA)', 'usr_sun_lab', 'processed')`
  );
  await db.query(
    `INSERT INTO lab_results (id, lab_request_id, result_summary, parameters_json, interpretation, reference_flag, entered_by, verified_by, verified_at, verification_status, report_document_id)
     VALUES
       ('lres_sun_1', 'lab_sun_1', 'All hematology parameters within normal reference ranges.',
        '[{"name":"WBC","value":"7.4","unit":"x10^9/L","range":"4.0-11.0"},{"name":"Hemoglobin","value":"14.2","unit":"g/dL","range":"13.0-17.0"},{"name":"Platelets","value":"245","unit":"x10^9/L","range":"150-400"}]',
        'No leukocytosis or thrombocytopenia noted.', 'normal', 'usr_sun_lab', 'usr_sun_lab', NOW(), 'verified', 'doc_file_sun_1')`
  );
  await db.query(
    `INSERT INTO reports (id, hospital_id, patient_id, report_type, title, source_ref_id, document_id, summary, status, created_by, approved_by)
     VALUES ('rep_sun_1', $1, 'pat_sun_1', 'lab_report', 'Complete Blood Count (CBC)', 'lab_sun_1', 'doc_file_sun_1', 'All hematology parameters within normal limits.', 'final', 'usr_sun_lab', 'usr_sun_lab')`,
    [hid]
  );

  // Nursing vitals, notes, doctor instructions & MAR
  await db.query(
    `INSERT INTO vitals (id, hospital_id, patient_id, admission_id, recorded_by, temperature_c, heart_rate, bp_systolic, bp_diastolic, spo2, respiratory_rate, blood_glucose, notes)
     VALUES
       ('vit_sun_1', $1, 'pat_sun_1', 'adm_sun_1', 'usr_sun_nur', 37.1, 78, 118, 76, 98, 16, 102, 'Afebrile, comfortable on room air'),
       ('vit_sun_2', $1, 'pat_sun_2', 'adm_sun_2', 'usr_sun_nur', 36.8, 92, 158, 96, 96, 18, 186, 'Elevated BP — notified attending cardiologist')`,
    [hid]
  );
  await db.query(
    `INSERT INTO nursing_notes (id, hospital_id, patient_id, admission_id, nurse_id, note_type, content, is_escalated)
     VALUES
       ('nn_sun_1', $1, 'pat_sun_1', 'adm_sun_1', 'usr_sun_nur', 'observation', 'Patient tolerating oral diet well. Urine output adequate.', FALSE),
       ('nn_sun_2', $1, 'pat_sun_2', 'adm_sun_2', 'usr_sun_nur', 'escalation', 'BP spiked to 158/96 at 09:00; Dr. Rohan Mehta informed via instruction board.', TRUE)`,
    [hid]
  );
  await db.query(
    `INSERT INTO doctor_instructions (id, hospital_id, patient_id, admission_id, doctor_id, instruction, priority, status)
     VALUES
       ('di_sun_1', $1, 'pat_sun_1', 'adm_sun_1', 'doc_sun_1', 'Record vitals Q4H and encourage 2.5L oral fluids daily.', 'normal', 'acknowledged'),
       ('di_sun_2', $1, 'pat_sun_2', 'adm_sun_2', 'doc_sun_2', 'Continuous ECG monitoring and repeat BP every 30 minutes.', 'urgent', 'pending')`,
    [hid]
  );
  await db.query(
    `INSERT INTO medication_administration (id, hospital_id, patient_id, admission_id, prescription_id, medication_name, dosage, route, scheduled_time, administered_time, status, administered_by, notes)
     VALUES ('mar_sun_1', $1, 'pat_sun_1', 'adm_sun_1', 'rx_sun_1', 'Paracetamol', '650 mg', 'oral', NOW() - INTERVAL '2 hours', NOW() - INTERVAL '2 hours', 'given', 'usr_sun_nur', 'Given post breakfast')`,
    [hid]
  );

  // Billing & Insurance
  await db.query(
    `INSERT INTO bills (id, hospital_id, bill_number, patient_id, admission_id, bill_type, items_json, subtotal, discount, tax, total_amount, paid_amount, insurance_covered, balance_amount, status, financial_discharge_status, created_by)
     VALUES
       ('bill_sun_1', $1, 'SUN-INV-2026-0001', 'pat_sun_1', 'adm_sun_1', 'ipd',
        '[{"description":"General Ward A Bed Charges (2 days)","qty":2,"rate":2500,"amount":5000},{"description":"Complete Blood Count (CBC)","qty":1,"rate":450,"amount":450},{"description":"Consultation & Nursing Care","qty":2,"rate":1200,"amount":2400}]',
        7850, 0, 0, 7850, 2000, 0, 5850, 'partially_paid', 'pending', 'usr_sun_bil')`,
    [hid]
  );
  await db.query(
    `INSERT INTO payments (id, hospital_id, bill_id, receipt_number, amount, payment_mode, reference_no, received_by)
     VALUES ('pay_sun_1', $1, 'bill_sun_1', 'SUN-RCP-2026-0001', 2000, 'upi', 'UPI-DEMO-88120', 'usr_sun_bil')`,
    [hid]
  );
  await db.query(
    `INSERT INTO insurance_policies (id, hospital_id, patient_id, insurer_name, tpa_name, policy_number, sum_insured, coverage_remaining, valid_from, valid_to, policy_document_id, status)
     VALUES ('pol_sun_1', $1, 'pat_sun_1', 'StarCare Health Insurance (DEMO)', 'MediAssist TPA (DEMO)', 'SH-2026-998812', 500000, 480000, '2026-01-01', '2026-12-31', 'doc_file_sun_2', 'active')`,
    [hid]
  );
  await db.query(
    `INSERT INTO claims (id, hospital_id, claim_number, patient_id, admission_id, bill_id, policy_id, claimed_amount, status, completeness_score, missing_documents_json, notes)
     VALUES ('clm_sun_1', $1, 'SUN-CLM-2026-0001', 'pat_sun_1', 'adm_sun_1', 'bill_sun_1', 'pol_sun_1', 7850, 'draft', 60, '["discharge_summary","final_bill"]', '[DEMO DATA] Pre-discharge claim packet awaiting discharge summary and final bill.')`,
    [hid]
  );

  // Consents
  await db.query(
    `INSERT INTO consent_records (id, hospital_id, patient_id, grantee_type, grantee_id, purpose, scope, status)
     VALUES ('con_sun_1', $1, 'pat_sun_1', 'hospital', 'hosp_sunrise', 'Treatment, labs, and discharge coordination', 'clinical,prescriptions,labs,billing', 'granted')`,
    [hid]
  );

  // Workflows & Notifications
  await db.query(
    `INSERT INTO workflows (id, request_id, hospital_id, workflow_type, patient_id, visit_or_admission_id, requested_by, assigned_role, status, summary)
     VALUES
       ('wf_sun_1', 'REQ-SUN-LAB-002', $1, 'laboratory', 'pat_sun_2', 'adm_sun_2', 'usr_sun_doc2', 'laboratory', 'pending', 'STAT High-Sensitivity Troponin I ordered for Diya Patel'),
       ('wf_sun_2', 'REQ-SUN-NUR-002', $1, 'nursing', 'pat_sun_2', 'adm_sun_2', 'usr_sun_doc2', 'nursing', 'pending', 'Urgent ECG monitoring and 30-min BP tracking for Diya Patel'),
       ('wf_sun_3', 'REQ-SUN-INS-001', $1, 'insurance', 'pat_sun_1', 'adm_sun_1', 'usr_sun_ins', 'insurance', 'requires_review', 'Claim SUN-CLM-2026-0001 missing discharge summary and final bill')`,
    [hid]
  );
  await db.query(
    `INSERT INTO notifications (id, hospital_id, recipient_role, patient_id, title, message, category, severity)
     VALUES
       ('ntf_sun_1', $1, 'laboratory', 'pat_sun_2', 'STAT Lab Order Received', 'Dr. Rohan Mehta ordered High-Sensitivity Troponin I for Diya Patel.', 'laboratory', 'critical'),
       ('ntf_sun_2', $1, 'doctor', 'pat_sun_2', 'Nursing BP Escalation', 'Sister Meera reported BP 158/96 for Diya Patel (ICU-1-01).', 'nursing', 'warning'),
       ('ntf_sun_3', $1, 'insurance', 'pat_sun_1', 'Claim Packet Incomplete', 'SUN-CLM-2026-0001 requires Discharge Summary & Final Bill before submission.', 'insurance', 'info')`,
    [hid]
  );

  // Sample HMS integration config (synthetic simulator)
  await db.query(
    `INSERT INTO integrations (id, hospital_id, system_name, integration_type, base_url, auth_mode, status, config_json)
     VALUES ('int_sun_1', $1, 'FHIR R4 Sandbox Simulator (DEMO)', 'simulator', 'https://simulator.medisense.local/fhir/r4', 'api_key', 'active', '{"mode":"synthetic_simulator","fhirVersion":"R4"}')`,
    [hid]
  );

  await recordAudit(db, {
    hospitalId: hid,
    actorUserId: 'usr_sun_admin',
    actorRole: 'admin',
    action: 'hospital.demo_seed',
    resourceType: 'hospital',
    resourceId: hid,
    metadata: { note: 'Synthetic DEMO DATA seeded for Sunrise Multispeciality Hospital' },
  });

  await ensureDailyRecordDefaults(db, hid);
}

export async function ensureDailyRecordDefaults(db: any, hospitalId: string) {
  const configs = [
    ['pain_score', 'Pain Score (0–10)', 'number', '[]', 1],
    ['mobility_status', 'Mobility Status', 'select', '["Independent","Assisted","Bedbound"]', 2],
    ['diet_tolerance', 'Diet Tolerance', 'text', '[]', 3],
  ];
  for (const [key, label, fieldType, opts, order] of configs) {
    await db.query(
      `INSERT INTO daily_record_field_configs (id, hospital_id, field_key, label, field_type, options_json, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (field_key) DO NOTHING`,
      [`drc_${hospitalId}_${key}`, hospitalId, key, label, fieldType, opts, order]
    );
  }

  if (hospitalId === 'hosp_sunrise') {
    const cnt = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM patient_daily_records');
    if (Number(cnt.rows[0]?.count || 0) === 0) {
      const adm = await db.query('SELECT id, patient_id FROM admissions WHERE id = $1', ['adm_sun_1']);
      if (adm.rows[0]) {
        const snapshot = {
          observed_at: new Date().toISOString(),
          vitals_json: JSON.stringify({ temperatureC: 37.0, bpSystolic: 118, bpDiastolic: 76, heartRate: 76, spo2: 98, respiratoryRate: 16 }),
          general_condition: 'Improving',
          nursing_assessment: '[DEMO DATA] Patient afebrile, alert, oriented, and comfortable on room air.',
          intake_output_json: JSON.stringify({ oralIntakeMl: 1800, ivFluidMl: 500, urineOutputMl: 1650 }),
          medication_summary: 'Paracetamol 650 mg PO given post breakfast; ORS tolerated well.',
          doctor_instructions_summary: 'Q4H vitals monitoring acknowledged and active.',
          procedures_care: 'IV cannula patent, dressing clean and dry.',
          investigation_updates: 'CBC verified & normal; reviewed by Dr. Ananya.',
          patient_progress: 'Good appetite; steady recovery from acute febrile illness.',
          alerts_concerns: '',
          custom_fields_json: JSON.stringify({ pain_score: '1', mobility_status: 'Independent', diet_tolerance: 'Soft diet well tolerated' }),
          status: 'finalized',
        };
        await db.query(
          `INSERT INTO patient_daily_records
           (id, hospital_id, record_number, patient_id, admission_id, observed_at, vitals_json, general_condition,
            nursing_assessment, intake_output_json, medication_summary, doctor_instructions_summary, procedures_care,
            investigation_updates, patient_progress, alerts_concerns, custom_fields_json, has_alert, status, version,
            nurse_id, nurse_name, last_edited_by, last_edited_by_name, finalized_by, finalized_at)
           VALUES ('dr_sun_1', $1, 'SUN-DR-2026-0001', 'pat_sun_1', 'adm_sun_1', NOW() - INTERVAL '3 hours', $2, $3, $4, $5, $6, $7, $8, $9, $10, '', $11, FALSE, 'finalized', 1, 'usr_sun_nur', 'Sister Meera Iyer', 'usr_sun_nur', 'Sister Meera Iyer', 'usr_sun_nur', NOW() - INTERVAL '2 hours')
           ON CONFLICT (id) DO NOTHING`,
          [
            hospitalId,
            snapshot.vitals_json,
            snapshot.general_condition,
            snapshot.nursing_assessment,
            snapshot.intake_output_json,
            snapshot.medication_summary,
            snapshot.doctor_instructions_summary,
            snapshot.procedures_care,
            snapshot.investigation_updates,
            snapshot.patient_progress,
            snapshot.custom_fields_json,
          ]
        );
        await db.query(
          `INSERT INTO patient_daily_record_versions
           (id, daily_record_id, version, change_type, changed_by_user_id, changed_by_name, changed_by_role, snapshot_json)
           VALUES ('drv_sun_1_v1', 'dr_sun_1', 1, 'finalized', 'usr_sun_nur', 'Sister Meera Iyer', 'nursing', $1)
           ON CONFLICT (daily_record_id, version) DO NOTHING`,
          [JSON.stringify(snapshot)]
        );
      }
    }
  }
}

async function seedApexHospital() {
  const hid = 'hosp_apex';
  const db = await tenantManager.getHospitalDb(hid);
  const existingUsers = await db.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
  if (Number(existingUsers.rows[0]?.count || 0) > 0) return;

  await seedBaseRbac(db);
  const pw = hashPassword(DEMO_PASSWORD);

  await db.query(
    `INSERT INTO departments (id, code, name, description)
     VALUES ('dept_apx_gen', 'GEN', 'General Medicine', 'Apex outpatient & inpatient care'),
            ('dept_apx_adm', 'ADM', 'Administration', 'Hospital operations')`
  );

  const apexAccounts = [
    { id: 'usr_apx_admin', email: 'admin@apex.demo', phone: '+919900000001', name: 'Kavita Rao', role: 'admin', dept: 'dept_apx_adm' },
    { id: 'usr_apx_doc1', email: 'doctor@apex.demo', phone: '+919900000002', name: 'Dr. Siddharth Verma', role: 'doctor', dept: 'dept_apx_gen' },
    { id: 'usr_apx_pat1', email: 'patient@apex.demo', phone: '+919900100001', name: 'Meenakshi Iyer', role: 'patient', dept: null },
  ];

  for (const a of apexAccounts) {
    await db.query(
      `INSERT INTO users (id, hospital_id, email, phone, password_hash, full_name, role, department_id, status, is_demo)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',TRUE)`,
      [a.id, hid, a.email, a.phone, pw, a.name, a.role, a.dept]
    );
    await registerDirectory(a.email, a.phone, hid, a.id, a.role);
  }

  await db.query(
    `INSERT INTO doctors (id, user_id, doctor_code, department_id, specialization, qualification, registration_number, consultation_fee, is_available)
     VALUES ('doc_apx_1', 'usr_apx_doc1', 'APX-DOC-201', 'dept_apx_gen', 'Family Medicine', 'MBBS, DNB', 'KMC-2018-9931', 800, TRUE)`
  );

  // CONFIDENTIAL record existing ONLY in Hospital B (Apex) — used to prove isolation!
  await db.query(
    `INSERT INTO patients (id, hospital_id, user_id, hospital_patient_id, full_name, dob, gender, blood_group, phone, email, address, allergies_json, chronic_conditions_json, medical_history_summary, identity_verified, is_demo)
     VALUES ('pat_apx_1', $1, 'usr_apx_pat1', 'APX-PT-2026-0001', 'Meenakshi Iyer', '1988-03-10', 'Female', 'B-', '+919900100001', 'patient@apex.demo', 'Indiranagar, Bengaluru', '["Latex"]', '["Hypothyroidism"]', '[DEMO DATA - APEX CONFIDENTIAL] Separate tenant patient record in Apex DB only.', TRUE, TRUE)`,
    [hid]
  );

  await db.query(
    `INSERT INTO prescriptions (id, hospital_id, rx_number, patient_id, doctor_id, diagnosis_summary, notes, status)
     VALUES ('rx_apx_1', $1, 'APX-RX-2026-0001', 'pat_apx_1', 'doc_apx_1', 'Hypothyroidism maintenance (APEX ONLY)', 'Isolated to Apex database.', 'active')`,
    [hid]
  );

  const apexBuf = Buffer.from(
    'APEX CONFIDENTIAL [DEMO DATA]\nOnly accessible by authenticated Apex Care Medical Center users.\nPatient: Meenakshi Iyer (APX-PT-2026-0001)\n',
    'utf8'
  );
  const stored = storageService.saveEncrypted('hosp_apex_vault', 'Apex_Confidential_DEMO.txt', apexBuf);
  await db.query(
    `INSERT INTO documents (id, hospital_id, patient_id, category, title, original_filename, mime_type, size_bytes, storage_key, sha256_hash, source, uploaded_by, visibility)
     VALUES ('doc_file_apx_1', $1, 'pat_apx_1', 'clinical_note', 'Apex Confidential Note', 'Apex_Confidential_DEMO.txt', 'text/plain', $2, $3, $4, 'Apex HMS', 'usr_apx_doc1', 'clinical_only')`,
    [hid, stored.sizeBytes, stored.storageKey, stored.sha256Hash]
  );

  await db.query(
    `INSERT INTO workflows (id, request_id, hospital_id, workflow_type, patient_id, requested_by, assigned_role, status, summary)
     VALUES ('wf_apx_1', 'REQ-APX-001', $1, 'prescription', 'pat_apx_1', 'usr_apx_doc1', 'patient', 'completed', 'Apex-only workflow record (must NEVER appear in Sunrise)')`,
    [hid]
  );

  await db.query(
    `INSERT INTO integrations (id, hospital_id, system_name, integration_type, base_url, auth_mode, status, config_json)
     VALUES ('int_apx_1', $1, 'Legacy Apex HMS Bridge (DEMO)', 'rest', 'https://legacy-hms.apex.local/api', 'oauth2', 'active', '{"mode":"synthetic_simulator"}')`,
    [hid]
  );
}

// Run directly via CLI: npm run seed
if (process.argv[1] && process.argv[1].endsWith('seed.ts')) {
  seedIfEmpty(false)
    .then((res) => {
      console.log(res.message);
      return tenantManager.closeAll();
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
