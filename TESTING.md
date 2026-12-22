# MediSense AI — Testing Report

## Executed Automated Tests
Command executed:
```powershell
cd backend
npm.cmd test
```
Runtime: Node.js v24.20.0 + `tsx --test` against real isolated `@electric-sql/pglite` PostgreSQL database instances per hospital.

### Latest Verified Run Result (`2026-12-22`)
- **Total Suites:** 1
- **Total Tests:** 6
- **Passed:** 6
- **Failed:** 0
- **Duration:** ~19.2s (includes full fresh schema migration + seed of 2 isolated hospital DBs)

| # | Test Case | Status | Verified Assertions |
| :-: | :--- | :---: | :--- |
| 1 | Separate PostgreSQL DB directories per hospital | **PASS** | `registry_db`, `medisense_hosp_sunrise_db`, `medisense_hosp_apex_db` exist independently |
| 2 | Authentication, role redirects, OTP & session revocation | **PASS** | 401 on wrong password & no auth; redirect paths verified; demo OTP issued & verified; revoked session immediately returns 401 |
| 3 | Strict cross-hospital isolation | **PASS** | Spoofed `X-Hospital-Id` → 403; Sunrise doctor blocked from Apex patient (404) & doc (404); Sunrise admin blocked from Apex workflow (404); AI search returns 0 Apex patients; Apex doctor reads own patient & doc (200) |
| 4 | RBAC least-privilege | **PASS** | Admin blocked from doctor chart (403); Reception blocked from private doc download (403); Billing blocked from prescription creation (403) |
| 5 | Full interconnected hospital workflows + idempotency | **PASS** | Duplicate patient prevented (409); Rx idempotency deduplicated; unverified lab report hidden from patient & visible after verification; nursing vitals/notes saved; discharge AI draft stays `pending_review` until doctor signs; billing finalize clears discharge; insurance AI verify returns 100% completeness; claim submit blocked (409) until human approval then succeeds |
| 6 | Patient versioned offline sync, conflict detection, FHIR R4 & backup | **PASS** | Sync pull succeeds; stale `baseVersion` triggers conflict entry; FHIR R4 `Patient` resource exported; hospital backup JSON written to disk |

### Bug Caught & Fixed During Testing
- **PostgreSQL parameter cast bug** in `insurance.routes.ts` (`POST /api/insurance/claims/:id/status`): reusing `$1` in both `SET status = $1` and `CASE WHEN $1 = 'submitted'` caused `inconsistent types deduced for parameter $1`. Fixed with explicit `$1::text` casts across `insurance.routes.ts`, `nursing.routes.ts`, and `admin.routes.ts`.

## Frontend Build Verification
Command executed:
```powershell
cd frontend
npm.cmd run build
```
- **Result:** PASS (`1911 modules transformed`, built in `6.51s`, 0 errors)
- Output: `dist/index.html` (0.85 kB), `dist/assets/index-CpJ70Yah.css` (23.21 kB), `dist/assets/index-KxSmp9F3.js` (365.60 kB)

## Tests NOT Yet Executed
- Production PostgreSQL server (`DB_MODE=postgres`) integration test (Postgres server not installed on this workstation).
- Automated Playwright browser E2E visual tests across all 8 portals.
- Live OpenRouter API call test (requires `OPENROUTER_API_KEY`).
