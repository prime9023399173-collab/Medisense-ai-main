# MediSense AI — Database Schema Reference

All SQL migrations are standard PostgreSQL DDL stored under:
- `backend/src/db/migrations/registry/001_init.sql`
- `backend/src/db/migrations/hospital/001_init.sql`

Run migrations across registry and ALL active hospital databases via:
```powershell
cd backend
npm.cmd run migrate
```

## Central Registry Database (`medisense_registry`) — NO Clinical Data
| Table | Purpose |
| :--- | :--- |
| `schema_migrations` | Version tracking for registry schema |
| `hospitals` | Tenant metadata, `db_name`, encrypted `db_url_encrypted`, `storage_namespace`, `hms_mode`, `status`, AI approval flag |
| `user_directory` | Login identifier routing (`email`, `phone`, `hospital_id`, `user_id_in_tenant`, `role`) |
| `cross_hospital_consents` | Explicit auditable consent for cross-hospital sharing (never auto-merged) |
| `tenant_migrations` | Tracks applied migration versions per hospital DB |

## Per-Hospital Database (39 Normalized Tables per Tenant)
- **Organization & RBAC:** `departments`, `roles`, `permissions`, `role_permissions`, `users`, `staff`, `doctors`, `wards`, `beds`, `hospital_settings`
- **Patient & Identity:** `patients` (unique `hospital_patient_id`, `version`), `patient_identity_mappings`
- **OPD & IPD:** `appointments`, `opd_visits`, `admissions` (`discharge_checklist_json`, `version`), `referrals`
- **Clinical:** `clinical_notes`, `diagnoses`, `prescriptions` (`idempotency_key`), `prescription_items`, `discharge_summaries` (`ai_drafted`, `approved_by`, `approved_at`)
- **Laboratory:** `lab_requests` (`idempotency_key`), `lab_samples` (unique `sample_barcode`), `lab_results` (`verification_status` gate), `reports`
- **Nursing:** `vitals`, `nursing_notes` (`is_escalated`), `doctor_instructions`, `medication_administration`
- **Billing & Insurance:** `bills` (`financial_discharge_status`, `version`), `payments`, `insurance_policies`, `claims` (`completeness_score`, `missing_documents_json`, `inconsistencies_json`, `human_review_checklist_json`, `approved_for_submission_by`), `claim_documents`
- **Documents & Security:** `documents` (encrypted private `storage_key`, `sha256_hash`, `visibility`), `consent_records`, `devices`, `sessions` (`token_jti`, `revoked_at`), `otp_challenges`, `audit_logs` (`prev_hash`, `entry_hash` SHA-256 chain)
- **Coordination & AI:** `notifications`, `workflows` (`request_id`, `idempotency_key`, `retry_count`), `workflow_events`, `sync_events`, `integrations`, `integration_logs`, `ai_request_logs`

All key entities include PKs, FKs, unique constraints, indexes, timestamps, soft-delete columns (`deleted_at`) where appropriate, and optimistic `version` columns for sync conflict detection.
