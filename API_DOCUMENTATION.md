# MediSense AI — REST & SSE API Documentation

Base URL: `http://localhost:4000/api`
Auth: `Authorization: Bearer <JWT>` (except public `/health`, `/auth/hospitals`, `/auth/login`, `/auth/otp/*`).

## Health & Auth
- `GET /api/health` — Service status, DB mode, AI mode.
- `GET /api/auth/hospitals` — Active hospital list (non-sensitive metadata only).
- `POST /api/auth/login` — `{ email, password, hospitalCode? }` → `{ token, redirectTo, user, hospital, sessionId }`.
- `POST /api/auth/otp/request` — `{ phone }` → generates OTP (`demoOtp` only in `DEMO_MODE=true`).
- `POST /api/auth/otp/verify` — `{ phone, otp }` → issues JWT & session.
- `GET /api/auth/me` — Current verified user, hospital, permissions.
- `POST /api/auth/logout` — Revokes current session in hospital DB.
- `GET /api/auth/sessions` — List active/revoked user sessions.
- `POST /api/auth/sessions/:sessionId/revoke` — Remote session & device revocation.

## Patient Portal (`role: patient`)
- `GET /api/patient/dashboard` — Full patient bundle (only **verified** labs & **approved** discharge summaries).
- `PATCH /api/patient/profile` — Optimistic version check (`409` on sync conflict).
- `POST /api/patient/sync` — Versioned offline push/pull with conflict logging.
- `POST /api/patient/consents` / `POST /api/patient/consents/:id/revoke`
- `POST /api/patient/devices/:id/revoke`

## Reception Portal (`role: reception | admin`)
- `GET /api/reception/overview` — Demographics, appointments, queue, doctors, beds (no clinical notes).
- `GET /api/reception/patients/search?q=` — Returning patient lookup.
- `POST /api/reception/patients` — Register with duplicate detection (`409` + `existingPatient`).
- `POST /api/reception/appointments` — Book & generate OPD token.
- `POST /api/reception/appointments/:id/checkin` — Move to doctor OPD queue.
- `POST /api/reception/admissions` — Atomic bed assignment + nursing workflow.

## Doctor Portal (`role: doctor`)
- `GET /api/doctor/dashboard`
- `GET /api/doctor/patients/:id` — Full clinical chart (audited).
- `POST /api/doctor/notes` — SOAP clinical note + optional diagnosis.
- `POST /api/doctor/prescriptions` — Digital Rx with `idempotencyKey` support.
- `POST /api/doctor/lab-requests` — Order investigation (routes to Lab).
- `POST /api/doctor/instructions` — Send nursing instruction.
- `POST /api/doctor/referrals`
- `POST /api/doctor/admissions/:id/initiate-discharge` — AI draft (`pending_review`) + billing workflow.
- `POST /api/doctor/discharge-summaries/:id/approve` — Clinician edit & sign-off (`approved`).

## Laboratory Portal (`role: laboratory`)
- `GET /api/lab/dashboard`
- `POST /api/lab/requests/:id/collect-sample` — Barcode generation.
- `POST /api/lab/requests/:id/start-processing`
- `POST /api/lab/requests/:id/enter-result` — Stored as `pending_review` (hidden from patient).
- `POST /api/lab/requests/:id/verify` — Approve/reject; generates encrypted report doc & notifies doctor/patient.

## Nursing Portal (`role: nursing`)
- `GET /api/nursing/dashboard`
- `POST /api/nursing/vitals` — Auto-alerts doctors on critical thresholds.
- `POST /api/nursing/notes` — Supports `isEscalated`.
- `POST /api/nursing/instructions/:id/status` — `acknowledged` / `completed`.
- `POST /api/nursing/mar` — Medication administration record.
- `PATCH /api/nursing/admissions/:id/checklist`

## Billing Portal (`role: billing | admin`)
- `GET /api/billing/dashboard`
- `POST /api/billing/bills` — Supports `autoCollectAdmissionCharges: true`.
- `POST /api/billing/bills/:id/payments` — Atomic receipt generation.
- `POST /api/billing/bills/:id/finalize` — Financial discharge clearance + auto-triggers Insurance.

## Insurance / TPA Portal (`role: insurance | admin`)
- `GET /api/insurance/dashboard`
- `POST /api/insurance/policies`
- `POST /api/insurance/claims`
- `POST /api/insurance/claims/:id/ai-verify` — Completeness, missing docs, inconsistencies, checklist.
- `POST /api/insurance/claims/:id/human-approve` — Required before submission!
- `POST /api/insurance/claims/:id/status` — Manual authorized updates (`submitted` blocked with `409` without approval).

## Admin, Workflows, Documents, AI, Integrations
- `GET /api/admin/overview`, `POST /api/admin/staff`, `POST /api/admin/departments`, `PATCH /api/admin/beds/:id`, `POST /api/admin/settings`, `POST /api/admin/backup`, `POST /api/admin/hospitals/onboard`
- `GET /api/workflows`, `GET /api/workflows/:id`, `POST /api/workflows/:id/transition`
- `GET /api/notifications`, `POST /api/notifications/:id/read`, `GET /api/notifications/stream` (SSE)
- `POST /api/documents/upload`, `GET /api/documents/:id/download`
- `POST /api/ai/classify-document`, `POST /api/ai/search`, `POST /api/ai/admin-summary`, `GET /api/ai/logs`
- `GET /api/integrations`, `POST /api/integrations`, `POST /api/integrations/:id/simulate-sync`, `POST /api/integrations/logs/:logId/retry`, `GET /api/integrations/fhir/Patient/:id`
