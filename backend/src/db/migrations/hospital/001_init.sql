-- =============================================================================
-- MediSense AI - Per-Hospital Clinical & HMS Database Schema (Migration 001)
-- Every hospital gets its OWN completely isolated PostgreSQL database running
-- this identical versioned schema.
-- =============================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(64) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS departments (
  id VARCHAR(64) PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS roles (
  code VARCHAR(32) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT,
  is_system BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS permissions (
  code VARCHAR(80) PRIMARY KEY,
  module VARCHAR(40) NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_code VARCHAR(32) NOT NULL REFERENCES roles(code),
  permission_code VARCHAR(80) NOT NULL REFERENCES permissions(code),
  PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  phone VARCHAR(40),
  password_hash TEXT NOT NULL,
  full_name VARCHAR(200) NOT NULL,
  role VARCHAR(32) NOT NULL REFERENCES roles(code),
  department_id VARCHAR(64) REFERENCES departments(id),
  status VARCHAR(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'locked')),
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);

CREATE TABLE IF NOT EXISTS staff (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL UNIQUE REFERENCES users(id),
  employee_code VARCHAR(64) NOT NULL UNIQUE,
  department_id VARCHAR(64) REFERENCES departments(id),
  designation VARCHAR(120) NOT NULL,
  shift VARCHAR(32) DEFAULT 'day',
  phone VARCHAR(40),
  joined_at DATE,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS doctors (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL UNIQUE REFERENCES users(id),
  doctor_code VARCHAR(64) NOT NULL UNIQUE,
  department_id VARCHAR(64) REFERENCES departments(id),
  specialization VARCHAR(160) NOT NULL,
  qualification VARCHAR(200),
  registration_number VARCHAR(100),
  consultation_fee NUMERIC(12,2) NOT NULL DEFAULT 500,
  availability_json TEXT NOT NULL DEFAULT '{"days":["Mon","Tue","Wed","Thu","Fri","Sat"],"hours":"09:00-17:00"}',
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS wards (
  id VARCHAR(64) PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  department_id VARCHAR(64) REFERENCES departments(id),
  ward_type VARCHAR(40) NOT NULL DEFAULT 'general',
  floor VARCHAR(32),
  daily_rate NUMERIC(12,2) NOT NULL DEFAULT 2500,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS beds (
  id VARCHAR(64) PRIMARY KEY,
  ward_id VARCHAR(64) NOT NULL REFERENCES wards(id),
  bed_number VARCHAR(32) NOT NULL UNIQUE,
  status VARCHAR(32) NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'cleaning', 'maintenance')),
  current_admission_id VARCHAR(64),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS patients (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  user_id VARCHAR(64) UNIQUE REFERENCES users(id),
  hospital_patient_id VARCHAR(64) NOT NULL UNIQUE,
  full_name VARCHAR(200) NOT NULL,
  dob DATE,
  gender VARCHAR(24),
  blood_group VARCHAR(12),
  phone VARCHAR(40) NOT NULL,
  email VARCHAR(255),
  address TEXT,
  emergency_contact_name VARCHAR(160),
  emergency_contact_phone VARCHAR(40),
  emergency_contact_relation VARCHAR(80),
  allergies_json TEXT NOT NULL DEFAULT '[]',
  chronic_conditions_json TEXT NOT NULL DEFAULT '[]',
  medical_history_summary TEXT,
  identity_verified BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_patients_phone ON patients(phone);
CREATE INDEX IF NOT EXISTS idx_patients_hid ON patients(hospital_patient_id);
CREATE INDEX IF NOT EXISTS idx_patients_name ON patients(LOWER(full_name));

CREATE TABLE IF NOT EXISTS patient_identity_mappings (
  id VARCHAR(64) PRIMARY KEY,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  system_name VARCHAR(100) NOT NULL,
  external_id VARCHAR(128) NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (system_name, external_id)
);

CREATE TABLE IF NOT EXISTS appointments (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  department_id VARCHAR(64) REFERENCES departments(id),
  appointment_date DATE NOT NULL,
  slot_time VARCHAR(20) NOT NULL,
  token_number VARCHAR(24),
  visit_type VARCHAR(32) NOT NULL DEFAULT 'opd' CHECK (visit_type IN ('opd', 'followup', 'emergency', 'teleconsult')),
  reason TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show')),
  checked_in_at TIMESTAMPTZ,
  created_by VARCHAR(64) REFERENCES users(id),
  idempotency_key VARCHAR(120) UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS opd_visits (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  visit_number VARCHAR(64) NOT NULL UNIQUE,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  department_id VARCHAR(64) REFERENCES departments(id),
  appointment_id VARCHAR(64) REFERENCES appointments(id),
  token_number VARCHAR(24),
  chief_complaint TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'in_consultation', 'completed', 'referred_ipd', 'cancelled')),
  visit_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS admissions (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  admission_number VARCHAR(64) NOT NULL UNIQUE,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  admitting_doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  department_id VARCHAR(64) REFERENCES departments(id),
  ward_id VARCHAR(64) REFERENCES wards(id),
  bed_id VARCHAR(64) REFERENCES beds(id),
  admission_reason TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'admitted' CHECK (status IN ('admitted', 'discharge_initiated', 'doctor_approved', 'billing_cleared', 'discharged', 'cancelled')),
  admitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  discharge_initiated_at TIMESTAMPTZ,
  discharged_at TIMESTAMPTZ,
  discharge_checklist_json TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admissions_patient ON admissions(patient_id);
CREATE INDEX IF NOT EXISTS idx_admissions_status ON admissions(status);

CREATE TABLE IF NOT EXISTS clinical_notes (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  opd_visit_id VARCHAR(64) REFERENCES opd_visits(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  note_type VARCHAR(40) NOT NULL DEFAULT 'consultation',
  subjective TEXT,
  objective TEXT,
  assessment TEXT,
  plan TEXT,
  instructions TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS diagnoses (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  opd_visit_id VARCHAR(64) REFERENCES opd_visits(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  icd_code VARCHAR(32),
  title VARCHAR(255) NOT NULL,
  severity VARCHAR(32) DEFAULT 'moderate',
  status VARCHAR(32) DEFAULT 'active',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS prescriptions (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  rx_number VARCHAR(64) NOT NULL UNIQUE,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  opd_visit_id VARCHAR(64) REFERENCES opd_visits(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  diagnosis_summary TEXT,
  notes TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'completed', 'cancelled')),
  idempotency_key VARCHAR(120) UNIQUE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS prescription_items (
  id VARCHAR(64) PRIMARY KEY,
  prescription_id VARCHAR(64) NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  medication_name VARCHAR(200) NOT NULL,
  dosage VARCHAR(80) NOT NULL,
  frequency VARCHAR(80) NOT NULL,
  duration VARCHAR(80) NOT NULL,
  route VARCHAR(40) DEFAULT 'oral',
  instructions TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS documents (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) REFERENCES patients(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  category VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  storage_key VARCHAR(512) NOT NULL UNIQUE,
  sha256_hash VARCHAR(64),
  source VARCHAR(120) NOT NULL DEFAULT 'MediSense HMS',
  uploaded_by VARCHAR(64) REFERENCES users(id),
  visibility VARCHAR(32) NOT NULL DEFAULT 'authorized' CHECK (visibility IN ('authorized', 'clinical_only', 'patient_visible', 'billing_visible')),
  is_encrypted BOOLEAN NOT NULL DEFAULT TRUE,
  ai_classification VARCHAR(100),
  ai_summary TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS lab_requests (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  order_number VARCHAR(64) NOT NULL UNIQUE,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  opd_visit_id VARCHAR(64) REFERENCES opd_visits(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  test_code VARCHAR(40) NOT NULL,
  test_name VARCHAR(200) NOT NULL,
  category VARCHAR(80) DEFAULT 'pathology',
  priority VARCHAR(24) NOT NULL DEFAULT 'routine' CHECK (priority IN ('routine', 'urgent', 'stat')),
  clinical_notes TEXT,
  charge_amount NUMERIC(12,2) NOT NULL DEFAULT 500,
  status VARCHAR(32) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'sample_collected', 'processing', 'result_entered', 'verified', 'rejected', 'cancelled')),
  idempotency_key VARCHAR(120) UNIQUE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lab_samples (
  id VARCHAR(64) PRIMARY KEY,
  lab_request_id VARCHAR(64) NOT NULL REFERENCES lab_requests(id),
  sample_barcode VARCHAR(80) NOT NULL UNIQUE,
  sample_type VARCHAR(80) NOT NULL,
  collected_by VARCHAR(64) REFERENCES users(id),
  collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  condition_notes TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'collected'
);

CREATE TABLE IF NOT EXISTS lab_results (
  id VARCHAR(64) PRIMARY KEY,
  lab_request_id VARCHAR(64) NOT NULL UNIQUE REFERENCES lab_requests(id),
  result_summary TEXT NOT NULL,
  parameters_json TEXT NOT NULL DEFAULT '[]',
  interpretation TEXT,
  reference_flag VARCHAR(24) DEFAULT 'normal' CHECK (reference_flag IN ('normal', 'abnormal', 'critical')),
  entered_by VARCHAR(64) REFERENCES users(id),
  entered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_by VARCHAR(64) REFERENCES users(id),
  verified_at TIMESTAMPTZ,
  verification_status VARCHAR(32) NOT NULL DEFAULT 'pending_review' CHECK (verification_status IN ('pending_review', 'verified', 'rejected')),
  rejection_reason TEXT,
  report_document_id VARCHAR(64) REFERENCES documents(id),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reports (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  report_type VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  source_ref_id VARCHAR(64),
  document_id VARCHAR(64) REFERENCES documents(id),
  summary TEXT,
  status VARCHAR(32) NOT NULL DEFAULT 'final' CHECK (status IN ('draft', 'final', 'amended')),
  created_by VARCHAR(64) REFERENCES users(id),
  approved_by VARCHAR(64) REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vitals (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  recorded_by VARCHAR(64) NOT NULL REFERENCES users(id),
  temperature_c NUMERIC(5,2),
  heart_rate INTEGER,
  bp_systolic INTEGER,
  bp_diastolic INTEGER,
  spo2 INTEGER,
  respiratory_rate INTEGER,
  blood_glucose NUMERIC(6,2),
  notes TEXT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS nursing_notes (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  nurse_id VARCHAR(64) NOT NULL REFERENCES users(id),
  note_type VARCHAR(40) NOT NULL DEFAULT 'observation',
  content TEXT NOT NULL,
  is_escalated BOOLEAN NOT NULL DEFAULT FALSE,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS doctor_instructions (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  instruction TEXT NOT NULL,
  priority VARCHAR(24) NOT NULL DEFAULT 'normal',
  status VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'acknowledged', 'completed')),
  acknowledged_by VARCHAR(64) REFERENCES users(id),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS medication_administration (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  prescription_id VARCHAR(64) REFERENCES prescriptions(id),
  medication_name VARCHAR(200) NOT NULL,
  dosage VARCHAR(80) NOT NULL,
  route VARCHAR(40) DEFAULT 'oral',
  scheduled_time TIMESTAMPTZ,
  administered_time TIMESTAMPTZ,
  status VARCHAR(32) NOT NULL DEFAULT 'given' CHECK (status IN ('scheduled', 'given', 'missed', 'held', 'refused')),
  administered_by VARCHAR(64) NOT NULL REFERENCES users(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS discharge_summaries (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  admission_id VARCHAR(64) NOT NULL UNIQUE REFERENCES admissions(id),
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  summary_text TEXT NOT NULL,
  diagnosis_at_discharge TEXT,
  hospital_course TEXT,
  medications_on_discharge TEXT,
  follow_up_instructions TEXT,
  ai_drafted BOOLEAN NOT NULL DEFAULT FALSE,
  ai_model_used VARCHAR(120),
  status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'approved')),
  approved_by VARCHAR(64) REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  document_id VARCHAR(64) REFERENCES documents(id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bills (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  bill_number VARCHAR(64) NOT NULL UNIQUE,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  opd_visit_id VARCHAR(64) REFERENCES opd_visits(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  bill_type VARCHAR(32) NOT NULL DEFAULT 'opd' CHECK (bill_type IN ('opd', 'ipd', 'lab', 'final')),
  items_json TEXT NOT NULL DEFAULT '[]',
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  insurance_covered NUMERIC(12,2) NOT NULL DEFAULT 0,
  balance_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'partially_paid', 'paid', 'insurance_pending', 'settled', 'cancelled')),
  financial_discharge_status VARCHAR(32) DEFAULT 'pending',
  finalized_at TIMESTAMPTZ,
  created_by VARCHAR(64) REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  bill_id VARCHAR(64) NOT NULL REFERENCES bills(id),
  receipt_number VARCHAR(64) NOT NULL UNIQUE,
  amount NUMERIC(12,2) NOT NULL,
  payment_mode VARCHAR(32) NOT NULL CHECK (payment_mode IN ('cash', 'card', 'upi', 'bank_transfer', 'insurance')),
  reference_no VARCHAR(120),
  received_by VARCHAR(64) REFERENCES users(id),
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS insurance_policies (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  insurer_name VARCHAR(200) NOT NULL,
  tpa_name VARCHAR(200),
  policy_number VARCHAR(120) NOT NULL,
  sum_insured NUMERIC(14,2) NOT NULL DEFAULT 0,
  coverage_remaining NUMERIC(14,2) NOT NULL DEFAULT 0,
  valid_from DATE,
  valid_to DATE,
  policy_document_id VARCHAR(64) REFERENCES documents(id),
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (patient_id, policy_number)
);

CREATE TABLE IF NOT EXISTS claims (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  claim_number VARCHAR(64) NOT NULL UNIQUE,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  admission_id VARCHAR(64) REFERENCES admissions(id),
  bill_id VARCHAR(64) REFERENCES bills(id),
  policy_id VARCHAR(64) REFERENCES insurance_policies(id),
  claimed_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  approved_amount NUMERIC(14,2),
  settled_amount NUMERIC(14,2),
  status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ai_reviewed', 'human_approved', 'submitted', 'query_raised', 'approved', 'partially_approved', 'rejected', 'settled')),
  completeness_score INTEGER DEFAULT 0,
  ai_verification_json TEXT,
  missing_documents_json TEXT NOT NULL DEFAULT '[]',
  inconsistencies_json TEXT NOT NULL DEFAULT '[]',
  human_review_checklist_json TEXT NOT NULL DEFAULT '[]',
  insurer_queries_json TEXT NOT NULL DEFAULT '[]',
  approved_for_submission_by VARCHAR(64) REFERENCES users(id),
  approved_for_submission_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  notes TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS claim_documents (
  id VARCHAR(64) PRIMARY KEY,
  claim_id VARCHAR(64) NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  document_id VARCHAR(64) NOT NULL REFERENCES documents(id),
  doc_type VARCHAR(64) NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  ai_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (claim_id, document_id)
);

CREATE TABLE IF NOT EXISTS consent_records (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  grantee_type VARCHAR(40) NOT NULL,
  grantee_id VARCHAR(120) NOT NULL,
  purpose TEXT NOT NULL,
  scope TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'granted' CHECK (status IN ('granted', 'revoked', 'expired')),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS devices (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL REFERENCES users(id),
  device_name VARCHAR(160) NOT NULL,
  device_type VARCHAR(40) NOT NULL DEFAULT 'web',
  fingerprint VARCHAR(160),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_sync_version INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL REFERENCES users(id),
  device_id VARCHAR(64) REFERENCES devices(id),
  hospital_id VARCHAR(64) NOT NULL,
  token_jti VARCHAR(128) NOT NULL UNIQUE,
  ip_address VARCHAR(64),
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS otp_challenges (
  id VARCHAR(64) PRIMARY KEY,
  phone VARCHAR(40) NOT NULL,
  otp_hash TEXT NOT NULL,
  purpose VARCHAR(40) NOT NULL DEFAULT 'login',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  recipient_user_id VARCHAR(64) REFERENCES users(id),
  recipient_role VARCHAR(32),
  patient_id VARCHAR(64) REFERENCES patients(id),
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  category VARCHAR(40) NOT NULL DEFAULT 'system',
  severity VARCHAR(24) NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'success', 'warning', 'critical')),
  related_entity_type VARCHAR(64),
  related_entity_id VARCHAR(64),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(recipient_user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notif_role ON notifications(recipient_role, is_read);

CREATE TABLE IF NOT EXISTS workflows (
  id VARCHAR(64) PRIMARY KEY,
  request_id VARCHAR(64) NOT NULL UNIQUE,
  hospital_id VARCHAR(64) NOT NULL,
  workflow_type VARCHAR(48) NOT NULL,
  patient_id VARCHAR(64) REFERENCES patients(id),
  visit_or_admission_id VARCHAR(64),
  requested_by VARCHAR(64) REFERENCES users(id),
  assigned_role VARCHAR(32) NOT NULL,
  assigned_user_id VARCHAR(64) REFERENCES users(id),
  status VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'in_progress', 'completed', 'rejected', 'cancelled', 'requires_review')),
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  related_documents_json TEXT NOT NULL DEFAULT '[]',
  idempotency_key VARCHAR(120) UNIQUE,
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workflows_role ON workflows(assigned_role, status);
CREATE INDEX IF NOT EXISTS idx_workflows_patient ON workflows(patient_id);

CREATE TABLE IF NOT EXISTS workflow_events (
  id VARCHAR(64) PRIMARY KEY,
  workflow_id VARCHAR(64) NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  from_status VARCHAR(32),
  to_status VARCHAR(32) NOT NULL,
  actor_user_id VARCHAR(64) REFERENCES users(id),
  actor_role VARCHAR(32),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sync_events (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  device_id VARCHAR(64),
  entity_type VARCHAR(48) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  client_version INTEGER,
  server_version INTEGER NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'synced' CHECK (status IN ('synced', 'conflict', 'resolved')),
  conflict_detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  actor_user_id VARCHAR(64),
  actor_role VARCHAR(32),
  action VARCHAR(120) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(120),
  outcome VARCHAR(24) NOT NULL DEFAULT 'success',
  ip_address VARCHAR(64),
  metadata_json TEXT NOT NULL DEFAULT '{}',
  prev_hash VARCHAR(64),
  entry_hash VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);

CREATE TABLE IF NOT EXISTS integrations (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  system_name VARCHAR(120) NOT NULL,
  integration_type VARCHAR(40) NOT NULL DEFAULT 'rest' CHECK (integration_type IN ('rest', 'hl7', 'fhir', 'simulator')),
  base_url TEXT,
  auth_mode VARCHAR(32) DEFAULT 'api_key',
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  config_json TEXT NOT NULL DEFAULT '{}',
  last_sync_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS integration_logs (
  id VARCHAR(64) PRIMARY KEY,
  integration_id VARCHAR(64) REFERENCES integrations(id),
  hospital_id VARCHAR(64) NOT NULL,
  direction VARCHAR(16) NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  resource_type VARCHAR(64) NOT NULL,
  external_ref_id VARCHAR(120),
  idempotency_key VARCHAR(120) UNIQUE,
  status VARCHAR(24) NOT NULL CHECK (status IN ('pending', 'success', 'failed', 'retrying')),
  attempts INTEGER NOT NULL DEFAULT 1,
  error_message TEXT,
  payload_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_request_logs (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  actor_user_id VARCHAR(64),
  actor_role VARCHAR(32),
  task_type VARCHAR(64) NOT NULL,
  model VARCHAR(120) NOT NULL,
  mode VARCHAR(24) NOT NULL CHECK (mode IN ('live_openrouter', 'synthetic_demo')),
  patient_id VARCHAR(64),
  tokens_estimate INTEGER DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'completed',
  safety_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hospital_settings (
  key VARCHAR(80) PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_by VARCHAR(64),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS referrals (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  from_doctor_id VARCHAR(64) NOT NULL REFERENCES doctors(id),
  to_department_id VARCHAR(64) REFERENCES departments(id),
  to_doctor_id VARCHAR(64) REFERENCES doctors(id),
  reason TEXT NOT NULL,
  urgency VARCHAR(24) DEFAULT 'routine',
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
