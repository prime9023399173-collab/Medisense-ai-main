# MediSense AI — Pending Tasks

## High Priority
- [ ] Run interactive browser visual QA across all 8 portals (login, mobile viewport, notifications drawer, modals).
- [ ] Test `DB_MODE=postgres` against a real PostgreSQL 15/16 instance with separate DB roles per hospital.
- [ ] Add server-side PDF generator for prescriptions, lab reports, discharge summaries, and final bills.
- [ ] Add Service Worker (`sw.js`) for full PWA offline asset shell caching (data cache already uses AES-256-GCM IndexedDB).

## Medium Priority
- [ ] Add automated frontend/E2E Playwright test suite covering login redirects and core UI flows.
- [ ] Add real SMS/OTP provider adapter behind env toggle (`SMS_PROVIDER=twilio|msg91|demo`).
- [ ] Add cross-hospital consent approval UI & audited read-only sharing endpoint using `cross_hospital_consents`.
- [ ] Expand FHIR R4 exports (`Observation`, `MedicationRequest`, `DiagnosticReport`, `DocumentReference`, `Claim`).
- [ ] Add background retry worker daemon for failed `integration_logs` and pending `workflows`.
- [ ] Add demo reset endpoint/script (`npm.cmd run reset-demo`) with admin confirmation.

## Low Priority / Production Scale
- [ ] Replace in-memory rate limiter and SSE pub/sub with Redis.
- [ ] Add S3/GCS private bucket adapter implementing the same `HospitalStorageService` interface.
- [ ] Optional: Python/FastAPI parity implementation if specifically required by deployment team.
