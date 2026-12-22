# MediSense AI — Project Status

**Last Updated:** 2026-12-22
**Estimated Completion (Functional Baseline):** ~88% (complete end-to-end runnable platform across all 8 portals, strict DB-per-hospital isolation, workflows, central live coordination, daily clinical records, AI engine, offline encrypted patient storage, tests, and docs; production hardening & external credentials remain).

## Implemented Architecture
- **Monorepo:** Modular monolith (`backend/` + `frontend/`).
- **Backend:** Node.js v24 + TypeScript + Hono REST/SSE API.
  - *Note:* Chosen over Python/FastAPI because Python & PostgreSQL Server are unavailable on this Windows machine. SQL migrations use standard PostgreSQL syntax and work with both embedded PGlite (per-hospital DB directory) and production `pg.Pool` (`DB_MODE=postgres`).
- **Frontend:** React 19 + TypeScript + Tailwind CSS + Vite + PWA manifest (`manifest.webmanifest`).
- **Multi-Hospital Isolation:**
  - Central registry DB (`registry_db`) stores ONLY tenant metadata, login directory mapping, and explicit cross-hospital consents — zero clinical data.
  - Each hospital receives its OWN PostgreSQL database (`medisense_hosp_sunrise_db`, `medisense_hosp_apex_db`, plus dynamic provisioning via `POST /api/admin/hospitals/onboard`).
  - Each hospital receives its OWN encrypted document vault namespace (`hosp_sunrise_vault`, `hosp_apex_vault`).
  - Server-side tenant DB selection derives strictly from verified JWT + active DB session row. Client-supplied `X-Hospital-Id` mismatches are rejected with `403`.

## Status Breakdown

| Module | Status | Tested | Notes |
| :--- | :--- | :--- | :--- |
| Central Tenant Registry & DB-per-Hospital Manager | **Implemented** | **Yes** | Physical DB dirs verified |
| Versioned Migrations (`registry` + `hospital`) | **Implemented** | **Yes** | Auto-runs on startup & CLI |
| Auth (Common Login, OTP Demo, JWT, Sessions, Revoke) | **Implemented** | **Yes** | scrypt hashing + revocation verified |
| RBAC Least-Privilege Matrix (8 roles) | **Implemented** | **Yes** | Admin/Reception/Billing boundaries tested |
| Private Encrypted Document Storage (AES-256-GCM) | **Implemented** | **Yes** | Per-hospital namespace & cross-tenant 404 |
| Tamper-Evident Audit Logs (SHA-256 chain) | **Implemented** | **Yes** | Scrubs secrets/passwords |
| Central Workflow Engine + Idempotency | **Implemented** | **Yes** | Rx/Lab/Discharge/Billing/Insurance linked |
| Persistent Notifications + Tenant-Scoped SSE | **Implemented** | Partial | REST tested; SSE browser smoke test pending |
| Patient Portal + Encrypted Offline Cache/Sync | **Implemented** | **Yes** | Conflict detection tested in API suite |
| Doctor Portal (Notes, Rx, Labs, Discharge AI + Sign) | **Implemented** | **Yes** | Full end-to-end API tested |
| Reception Portal (Dup Check, Queue, Tokens, Admit) | **Implemented** | **Yes** | Duplicate 409 verified |
| Lab Portal (Sample, Processing, Verify Gate) | **Implemented** | **Yes** | Unverified hidden from patient verified |
| Nursing Portal (Vitals, Notes, Instructions, MAR, Checklist) | **Implemented** | **Yes** | API verified |
| Admin Portal (KPIs, Staff, Beds, Audit, Backup, Onboard) | **Implemented** | **Yes** | Backup export file verified |
| Billing Portal (Auto-collect, Payments, Finalize) | **Implemented** | **Yes** | Triggers Insurance workflow verified |
| Insurance / TPA Portal (AI Verify, Human Gate, Manual) | **Implemented** | **Yes** | Auto-submit blocked until human approval |
| OpenRouter AI Engine + Synthetic Fallback | **Implemented** | **Yes (demo)** | Live OpenRouter requires `OPENROUTER_API_KEY` |
| HMS Integration Layer + FHIR R4 Patient Export | **Implemented** | **Yes** | Simulator + FHIR mapping tested |
| Production PostgreSQL `pg` Multi-DB Mode | **Implemented (code)** | **No** | Needs live Postgres server to execute |
| Live Browser E2E Visual Walkthrough | **Not run** | **No** | Vite bundle built; manual/Playwright pending |

## Required Environment Variables (see `.env.example`)
- `DB_MODE` (`pglite` locally, `postgres` in production)
- `REGISTRY_DATABASE_URL` + per-hospital DB URLs (only for `postgres` mode)
- `JWT_SECRET`, `ENCRYPTION_KEY` (required explicitly in production)
- `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `AI_ALLOW_EXTERNAL_PHI` (optional; defaults to safe synthetic demo mode)

## External Credentials Still Needed
1. Production PostgreSQL database cluster credentials per hospital tenant.
2. OpenRouter API key (plus signed hospital DPA/privacy approval before enabling `AI_ALLOW_EXTERNAL_PHI=true`).
3. SMS/OTP provider credentials (e.g. Twilio / MSG91) to replace demo OTP response.
4. Live external HMS / TPA API credentials (if integrating in Scenario B).
5. TLS/HTTPS certificates and managed object storage (S3/GCS with KMS) for cloud deployment.

## Known Limitations / Bugs
- Backend tests pass `6/6` (fixed PostgreSQL `$1::text` parameter cast bug discovered during testing).
- Patient portal PDF export is currently structured text/downloadable encrypted vault files (no server-side PDF generator yet).
- Service Worker for full offline shell caching (HTML/JS assets) is not registered yet (data cache uses AES-256-GCM IndexedDB).
- Rate limiter is in-memory (use Redis in multi-instance horizontal scaling).

## PART 26 Checkpoint — Central Live Synchronisation
- **Implemented:** DB-backed `sync_outbox_events`, idempotent domain events, 10-second backend retry loop, role-filtered catch-up API, tenant-isolated SSE, and frontend polling/SSE refresh.
- **Implemented:** Connected Nursing `Patient Daily Record` UI with Add/Edit, Save Draft, Submit/Finalise, Previous Records/Daily Timeline, and Correction History.
- **Implemented:** Immutable `patient_daily_record_versions` snapshots and optimistic base-version concurrency checks for nursing corrections.
- **Implemented:** Doctor IPD review of latest nursing daily records plus doctor instruction dispatch and nursing acknowledgement/completion status propagation.
- **Implemented:** Mutation queue for transient network failures; failed mutations are not displayed as persisted and are replayed automatically.
- **Test status:** Backend suite `6/6` passed on 2026-12-22. Backend build passed. Frontend production build passed after the queue scoping fix.
- **Runtime status:** Backend listening on `http://localhost:4000`; frontend listening on `http://localhost:3001` (port 3000 was occupied).

## Exact Next Steps
See [REMAINING_WORK.md](./REMAINING_WORK.md) and [CONTINUE_PROMPT.md](./CONTINUE_PROMPT.md).
