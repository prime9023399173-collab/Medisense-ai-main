-- =============================================================================
-- MediSense AI - Migration 002
-- PART 26: Central Live Data Synchronisation Outbox & Patient Daily Records
-- =============================================================================

-- Authoritative, durable, DB-backed event outbox for bidirectional sync across ALL 8 portals.
-- Zero hardcoded portal-to-portal wiring: every mutation writes here inside the hospital's own DB.
CREATE TABLE IF NOT EXISTS sync_outbox_events (
  seq BIGSERIAL PRIMARY KEY,
  event_id VARCHAR(64) NOT NULL UNIQUE,
  idempotency_key VARCHAR(160) UNIQUE,
  hospital_id VARCHAR(64) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(80) NOT NULL,
  action VARCHAR(48) NOT NULL,
  entity_version INTEGER NOT NULL DEFAULT 1,
  patient_id VARCHAR(64),
  admission_id VARCHAR(64),
  actor_user_id VARCHAR(64),
  actor_role VARCHAR(32),
  target_roles_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  delivery_status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'delivered', 'failed')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_outbox_seq ON sync_outbox_events(seq);
CREATE INDEX IF NOT EXISTS idx_outbox_status ON sync_outbox_events(delivery_status);
CREATE INDEX IF NOT EXISTS idx_outbox_patient ON sync_outbox_events(patient_id);

-- Configurable field definitions for Patient Daily Record (hospital-customizable)
CREATE TABLE IF NOT EXISTS daily_record_field_configs (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  field_key VARCHAR(64) NOT NULL UNIQUE,
  label VARCHAR(120) NOT NULL,
  field_type VARCHAR(32) NOT NULL DEFAULT 'text' CHECK (field_type IN ('text', 'textarea', 'number', 'select')),
  options_json TEXT NOT NULL DEFAULT '[]',
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Central Patient Daily Record (authoritative nursing record linked to Patient ID & Admission ID)
CREATE TABLE IF NOT EXISTS patient_daily_records (
  id VARCHAR(64) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL,
  record_number VARCHAR(64) NOT NULL UNIQUE,
  patient_id VARCHAR(64) NOT NULL REFERENCES patients(id),
  admission_id VARCHAR(64) NOT NULL REFERENCES admissions(id),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  vitals_json TEXT NOT NULL DEFAULT '{}',
  general_condition VARCHAR(64) NOT NULL DEFAULT 'Stable',
  nursing_assessment TEXT NOT NULL DEFAULT '',
  intake_output_json TEXT NOT NULL DEFAULT '{}',
  medication_summary TEXT NOT NULL DEFAULT '',
  doctor_instructions_summary TEXT NOT NULL DEFAULT '',
  procedures_care TEXT NOT NULL DEFAULT '',
  investigation_updates TEXT NOT NULL DEFAULT '',
  patient_progress TEXT NOT NULL DEFAULT '',
  alerts_concerns TEXT NOT NULL DEFAULT '',
  custom_fields_json TEXT NOT NULL DEFAULT '{}',
  has_alert BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'finalized', 'amended')),
  version INTEGER NOT NULL DEFAULT 1,
  nurse_id VARCHAR(64) NOT NULL REFERENCES users(id),
  nurse_name VARCHAR(200) NOT NULL,
  last_edited_by VARCHAR(64) REFERENCES users(id),
  last_edited_by_name VARCHAR(200),
  finalized_by VARCHAR(64) REFERENCES users(id),
  finalized_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_daily_rec_patient ON patient_daily_records(patient_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_rec_admission ON patient_daily_records(admission_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_rec_status ON patient_daily_records(status);

-- Immutable append-only version & correction history for every Patient Daily Record.
-- NEVER silently overwrites clinical history!
CREATE TABLE IF NOT EXISTS patient_daily_record_versions (
  id VARCHAR(64) PRIMARY KEY,
  daily_record_id VARCHAR(64) NOT NULL REFERENCES patient_daily_records(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  change_type VARCHAR(32) NOT NULL CHECK (change_type IN ('created', 'draft_saved', 'finalized', 'correction')),
  correction_reason TEXT,
  changed_by_user_id VARCHAR(64) REFERENCES users(id),
  changed_by_name VARCHAR(200),
  changed_by_role VARCHAR(32),
  snapshot_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (daily_record_id, version)
);

CREATE INDEX IF NOT EXISTS idx_daily_ver_rec ON patient_daily_record_versions(daily_record_id, version DESC);
