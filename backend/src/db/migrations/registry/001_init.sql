-- =============================================================================
-- MediSense AI - Central Hospital / Tenant Registry Schema (Migration 001)
-- NOTE: This database stores ONLY tenant routing metadata, auth index,
--       and explicit cross-hospital sharing consents.
--       NO clinical records, prescriptions, reports, or bills live here.
-- =============================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(64) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hospitals (
  id VARCHAR(64) PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(255) NOT NULL,
  city VARCHAR(120),
  state VARCHAR(120),
  country VARCHAR(80) NOT NULL DEFAULT 'India',
  phone VARCHAR(40),
  email VARCHAR(255),
  address TEXT,
  license_number VARCHAR(120),
  hms_mode VARCHAR(32) NOT NULL DEFAULT 'standalone' CHECK (hms_mode IN ('standalone', 'integrated')),
  status VARCHAR(32) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'onboarding', 'offboarded')),
  -- Separate DB configuration per hospital
  db_name VARCHAR(128) NOT NULL UNIQUE,
  db_url_encrypted TEXT,
  db_user VARCHAR(128),
  storage_namespace VARCHAR(128) NOT NULL UNIQUE,
  ai_external_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ai_model_override VARCHAR(128),
  settings_json TEXT NOT NULL DEFAULT '{}',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  offboarded_at TIMESTAMPTZ
);

-- Maps login identifier (email/phone) + hospital_id -> routing only (never stores clinical data)
-- Enables single common login page to securely resolve the user's hospital DB server-side.
CREATE TABLE IF NOT EXISTS user_directory (
  id VARCHAR(64) PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(40),
  hospital_id VARCHAR(64) NOT NULL REFERENCES hospitals(id),
  user_id_in_tenant VARCHAR(64) NOT NULL,
  role VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (email, hospital_id)
);

CREATE INDEX IF NOT EXISTS idx_user_dir_email ON user_directory(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_user_dir_phone ON user_directory(phone);
CREATE INDEX IF NOT EXISTS idx_user_dir_hospital ON user_directory(hospital_id);

-- Explicit, auditable cross-hospital record sharing consent registry.
-- Records are NEVER automatically merged across MediSense hospitals.
CREATE TABLE IF NOT EXISTS cross_hospital_consents (
  id VARCHAR(64) PRIMARY KEY,
  source_hospital_id VARCHAR(64) NOT NULL REFERENCES hospitals(id),
  source_patient_id VARCHAR(64) NOT NULL,
  target_hospital_id VARCHAR(64) NOT NULL REFERENCES hospitals(id),
  target_patient_id VARCHAR(64),
  scope TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'revoked', 'expired')),
  granted_by_user_id VARCHAR(64),
  purpose TEXT,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_migrations (
  id VARCHAR(96) PRIMARY KEY,
  hospital_id VARCHAR(64) NOT NULL REFERENCES hospitals(id),
  version VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (hospital_id, version)
);
