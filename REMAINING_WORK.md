# MediSense AI — Remaining Work Specification

Every item below is genuinely unfinished or untested in a live production environment. No placeholder is marked complete.

### 1. Live PostgreSQL Multi-Database Deployment Test
- **Relevant files:** `backend/src/db/tenant-manager.ts`, `backend/src/db/migrator.ts`, `docker-compose.yml`
- **Status:** Implemented in code (`PostgresPoolClient`), untested against live Postgres server.
- **Missing:** Per-hospital `CREATE DATABASE` + dedicated least-privilege role provisioning scripts in `backend/src/db/docker-init/`.
- **Dependencies:** PostgreSQL 15/16 server or Docker.
- **Next steps:** Start Postgres, configure `.env` with `DB_MODE=postgres`, run `npm.cmd run migrate`, run `npm.cmd test`.
- **Required tests:** Cross-hospital isolation test with real separate Postgres credentials.

### 2. Server-Side PDF Generation (Rx, Lab Report, Discharge, Final Bill)
- **Relevant files:** `backend/src/routes/doctor.routes.ts`, `lab.routes.ts`, `billing.routes.ts`, `document.routes.ts`
- **Status:** Currently stores and downloads clean encrypted `.txt` structured reports.
- **Missing:** Branded printable PDF documents (e.g., via `pdfkit` or Playwright print templates) saved into each hospital's encrypted vault.
- **Required tests:** Upload/download PDF integrity check + hospital isolation test.

### 3. PWA Service Worker & Offline Mutation Queue UI
- **Relevant files:** `frontend/public/manifest.webmanifest`, `frontend/src/services/offlineSync.ts`, `frontend/src/portals/PatientPortal.tsx`
- **Status:** Encrypted IndexedDB snapshot cache (`AES-256-GCM`) and backend `/api/patient/sync` conflict detection are implemented and API-tested; app shell Service Worker & interactive conflict-resolution UI modal are pending.
- **Next steps:** Register Vite PWA service worker, store queued profile edits when `navigator.onLine === false`, replay on `window` `online` event, surface conflict resolution modal.

### 4. Browser E2E Visual QA Across All 8 Portals
- **Relevant files:** `frontend/src/portals/*.tsx`
- **Status:** Production Vite build passes cleanly; live visual inspection not yet executed in browser.
- **Next steps:** Start backend + frontend, inspect Login + all 8 portals on desktop and mobile widths, fix any minor spacing/responsive issues, add Playwright tests.

### 5. Cross-Hospital Consent Sharing Workflow
- **Relevant files:** `backend/src/db/migrations/registry/001_init.sql` (`cross_hospital_consents`), `backend/src/routes/patient.routes.ts`
- **Status:** Registry schema table exists and patient dashboard queries it; request/approve/revoke/read-only share UI & API endpoints are not yet wired.
- **Required tests:** Verify sharing is denied when consent is `pending`/`revoked`/`expired` and granted read-only strictly within `scope` when `approved`.

### 6. Production External Adapters
- **OpenRouter live test:** Add `OPENROUTER_API_KEY` in `.env` and test structured JSON outputs with hospital DPA gate.
- **SMS OTP provider:** Wire Twilio/MSG91 adapter inside `backend/src/routes/auth.routes.ts`.
- **Object storage:** Add S3/GCS adapter alongside local encrypted FS storage in `backend/src/security/storage.ts`.
- **Redis:** Move rate limiter (`middleware.ts`) and SSE pub/sub (`notification.service.ts`) to Redis for horizontal scaling.

### 7. Optional Python/FastAPI Port
- **Status:** Not started (Python is not installed on the current workstation).
- **Note:** Current Node.js/TypeScript + Hono backend implements the full REST/SSE contract and real PostgreSQL schema cleanly.

### 8. Live Multi-User Daily-Record Browser QA
- **Status:** Backend APIs, daily-record UI, doctor review UI, live refresh, catch-up polling, and mutation replay are implemented.
- **Missing:** Controlled simultaneous-browser test with multiple users, including injected offline/reconnect conditions and concurrent correction conflicts.
- **Next steps:** Sign in as Nursing and Doctor accounts in separate browser sessions, create/edit/finalize daily records, verify Doctor refresh, dispatch instructions, verify Nursing status completion, and test an expired baseVersion (`409`) conflict.
