# CONTINUE_PROMPT.md — Ready-to-Paste Continuation Prompt

Copy and paste the block below into a fresh Antigravity Agent session to continue building MediSense AI without losing or rebuilding any completed work.

---

```text
You are continuing work on the existing MEDISENSE AI Multi-Hospital Healthcare Platform located at:
C:\Users\SumedhThorat\.gemini\antigravity\scratch\medisense-ai-platform

BEFORE making any edits, do ALL of the following:
1. Read README.md
2. Read PROJECT_STATUS.md
3. Read ARCHITECTURE.md
4. Read DATABASE_SCHEMA.md
5. Read REMAINING_WORK.md
6. Read TESTING.md
7. Read PENDING_TASKS.md
8. Inspect the existing backend/ and frontend/ source files.
9. Verify that the latest ZIP backup (`MediSense_Backup_v*.zip`) exists in the project directory and is readable.

CRITICAL RULES:
- Do NOT rebuild or overwrite completed, working modules unnecessarily.
- Do NOT weaken or bypass the separate-database-per-hospital tenant isolation (registry_db holds NO clinical data; never trust client-supplied hospitalId for DB selection).
- Never claim tests passed unless you actually executed them.
- Preserve all synthetic DEMO DATA markings and AI safety guardrails (human approval required for discharge signing & insurance claims).

CURRENT CHECKPOINT:
- Complete runnable full-stack baseline implemented (Node.js/TypeScript + Hono + PostgreSQL SQL migrations with separate PGlite DB per hospital + React 19/Tailwind/Vite frontend).
- All 8 portals built with one unified design system and common login (Patient, Doctor, Reception, Laboratory, Nursing, Admin, Billing, Insurance/TPA).
- PART 26 central live coordination is implemented: DB-backed outbox, 10-second retry loop, SSE + catch-up polling, Nursing daily records, immutable correction history, Doctor review/instructions, and client mutation replay queue.
- Backend automated tests: 6/6 PASSED (`cd backend && npm.cmd test`).
- Frontend production build: PASSED (`cd frontend && npm.cmd run build`).

YOUR NEXT PRIORITIES (from REMAINING_WORK.md):
1. Run simultaneous Nursing/Doctor browser sessions and verify daily-record propagation, doctor instructions, nursing status updates, correction history, and concurrent `409` conflicts.
2. Run visual/functional QA across all 8 portals on desktop and mobile; fix any UI or edge-case issues.
3. Add server-side PDF report generation (prescriptions, verified lab reports, approved discharge summaries, final bills) stored in each hospital's encrypted vault.
4. Complete the cross-hospital consent sharing endpoints & UI (`cross_hospital_consents`).
5. Add PWA service worker + full app-shell offline cache and conflict-resolution UI modal.
6. Expand FHIR R4 exports (Observation, MedicationRequest, DiagnosticReport) and live PostgreSQL/HMS adapters.
7. Run all tests after changes, update PROJECT_STATUS.md / REMAINING_WORK.md / TESTING.md / CONTINUE_PROMPT.md, and create the next versioned ZIP backup (`MediSense_Backup_v3.zip`, excluding node_modules, dist, .data, .env, *.zip).
```
