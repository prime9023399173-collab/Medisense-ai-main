# MediSense AI — Multi-Hospital Healthcare Management & Medical Intelligence Platform

**Commercial-grade, full-stack, multi-hospital HMS and coordination platform with strict separate-database-per-hospital isolation.**

> **Important Note on Runtime Stack:** Because Python and PostgreSQL Server are not installed on this workstation, the runnable backend is implemented in **Node.js + TypeScript + Hono** with **real PostgreSQL SQL schemas and migrations**, using **separate `@electric-sql/pglite` PostgreSQL database instances/directories per hospital** for zero-config local execution and `pg.Pool` per hospital for production PostgreSQL (`DB_MODE=postgres`). This allows every API, database migration, workflow, and cross-hospital isolation test to run and pass locally today without mock databases.

---

## Portals Included (Unified Login → Automatic Role Redirect)

1. **Patient Portal** (`/portal/patient`) — Identity, history, allergies, prescriptions, **verified-only** lab reports, appointments, admissions, discharge summaries, bills, insurance, encrypted document vault, consents, devices/remote revoke, AES-256-GCM encrypted offline cache & versioned sync.
2. **Doctor Portal** (`/portal/doctor`) — OPD queue, authorized patient directory & chart modal, SOAP clinical notes & diagnoses, digital prescriptions, lab orders, IPD & nursing feed, doctor instructions, discharge initiation with AI draft + clinician review & electronic sign-off, hospital-isolated intelligent search.
3. **Reception Portal** (`/portal/reception`) — Patient registration with **duplicate detection** & unique hospital-specific Patient ID, returning patient search/verification, appointments, OPD token generation, check-in queue, bed admission coordination (no clinical notes access).
4. **Laboratory Portal** (`/portal/laboratory`) — Incoming orders, sample collection & barcode tracking, processing, result entry (**unverified results hidden from patients**), pathologist verification & encrypted report publishing.
5. **Nursing Portal** (`/portal/nursing`) — Assigned IPD patients & beds, vitals logging with critical alerts, nursing notes & escalations, doctor instruction acknowledgement, Medication Administration Record (MAR), discharge readiness checklist.
6. **Admin / Management Portal** (`/portal/admin`) — Shared design-system anchor: KPI overview, AI operational briefing (aggregated metrics only), doctors/staff/departments, ward/bed management, workflow monitor, SHA-256 hash-chained audit logs, HMS integrations & FHIR simulator, hospital-specific backup export, and **new hospital tenant onboarding**.
7. **Billing Portal** (`/portal/billing`) — Patient bills, auto-collect ward + lab charges from admissions, payments & receipts, final bill generation & financial discharge clearance (triggers Insurance workflow automatically when policy exists).
8. **Insurance / TPA Portal** (`/portal/insurance`) — Policies, claims, **AI completeness check** (missing doc detection, inconsistency checks, human-review checklist), mandatory **human approval gate** before submission, manual insurer query/status/settlement tracking.

---

## Quick Start

### Option A: Windows 1-Click Start
Double-click `start-all.bat` in the project root.

### Option B: Manual Commands
```powershell
# Terminal 1 — Backend API (port 4000; auto-migrates & seeds 2 isolated demo hospitals)
cd backend
npm.cmd start

# Terminal 2 — Frontend Web App (port 3000)
cd frontend
npm.cmd run dev
```

### Run Automated Tests
```powershell
cd backend
npm.cmd test
```

### Production Build
```powershell
cd frontend
npm.cmd run build
```

---

## Pre-Seeded Demo Accounts (`DEMO DATA` — Password: `Demo@123`)

### Hospital A — Sunrise Multispeciality Hospital (`SUN`, DB: `medisense_hosp_sunrise_db`)
| Role | Email | Notes |
| :--- | :--- | :--- |
| Admin | `admin@sunrise.demo` | Operations, audit, tenant registry, backups |
| Doctor | `doctor@sunrise.demo` | Dr. Ananya Kulkarni (Internal Medicine) |
| Cardiologist | `cardiologist@sunrise.demo` | Dr. Rohan Mehta (Cardiology) |
| Reception | `reception@sunrise.demo` | Registration, queue, admissions |
| Laboratory | `lab@sunrise.demo` | Sample tracking & report verification |
| Nursing | `nursing@sunrise.demo` | Ward, vitals, MAR, discharge checklist |
| Billing | `billing@sunrise.demo` | Bills, payments, financial discharge |
| Insurance / TPA | `insurance@sunrise.demo` | Claims & AI verification |
| Patient | `patient@sunrise.demo` | Aarav Sharma (`SUN-PT-2026-0001`, Phone: `+919811100001`) |

### Hospital B — Apex Care Medical Center (`APX`, DB: `medisense_hosp_apex_db`)
| Role | Email | Notes |
| :--- | :--- | :--- |
| Admin | `admin@apex.demo` | Strictly isolated from Hospital A |
| Doctor | `doctor@apex.demo` | Dr. Siddharth Verma (can see Apex patient `Meenakshi Iyer`) |
| Patient | `patient@apex.demo` | Meenakshi Iyer (`APX-PT-2026-0001`) |

---

## Documentation Index
- [PROJECT_STATUS.md](./PROJECT_STATUS.md)
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md)
- [API_DOCUMENTATION.md](./API_DOCUMENTATION.md)
- [SECURITY.md](./SECURITY.md)
- [DEPLOYMENT.md](./DEPLOYMENT.md)
- [TESTING.md](./TESTING.md)
- [INTEGRATIONS.md](./INTEGRATIONS.md)
- [PENDING_TASKS.md](./PENDING_TASKS.md)
- [REMAINING_WORK.md](./REMAINING_WORK.md)
- [CONTINUE_PROMPT.md](./CONTINUE_PROMPT.md)
- [.env.example](./.env.example)
