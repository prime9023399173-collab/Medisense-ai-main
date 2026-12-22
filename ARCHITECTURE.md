# MediSense AI — System Architecture

## 1. Multi-Hospital Tenant Isolation (Separate Database Per Hospital)

```
┌───────────────────────────────────────────────────────────────────┐
│                    Unified React + TS Frontend                    │
│        Single Common Login → Automatic Role Dashboard (8)         │
│    Encrypted Patient Local Vault (Web Crypto AES-256-GCM + IDB)   │
└───────────────────────────────┬───────────────────────────────────┘
                                │ HTTPS + Bearer JWT (no trusted hospital_id!)
                                ▼
┌───────────────────────────────────────────────────────────────────┐
│            MediSense API Backend (Hono + TypeScript)              │
│  ┌─────────────┐ ┌───────────────┐ ┌───────────┐ ┌─────────────┐  │
│  │ Auth / OTP  │ │ Strict Tenant │ │ Workflow  │ │ OpenRouter  │  │
│  │ & Sessions  │ │  DB Resolver  │ │  Engine   │ │ AI Guardrail│  │
│  └─────────────┘ └───────┬───────┘ └───────────┘ └─────────────┘  │
└──────────────────────────┼────────────────────────────────────────┘
                           │
         ┌─────────────────┼──────────────────────┐
         ▼                 ▼                      ▼
┌─────────────────┐ ┌─────────────────┐  ┌─────────────────┐
│ Registry DB     │ │ Hospital A DB   │  │ Hospital B DB   │
│ (NO PHI!)       │ │ Sunrise (SUN)   │  │ Apex (APX)      │
│ • hospitals     │ │ • 39 tables     │  │ • 39 tables     │
│ • user_directory│ │ • own creds     │  │ • own creds     │
│ • x_consents    │ │ • own audit log │  │ • own audit log │
│ • migrations    │ │ • SUN vault/    │  │ • APX vault/    │
└─────────────────┘ └─────────────────┘  └─────────────────┘
```

### Core Isolation Rules
1. **Zero Shared Clinical DB:** Never uses a single database filtered by `hospital_id`.
2. **Untrusted Frontend:** The backend NEVER trusts a client-supplied `hospital_id` header, query param, or body field for database routing. Any mismatching `X-Hospital-Id` header returns HTTP `403`.
3. **Authoritative Routing:**
   - During login, `user_directory` maps `email/phone` → `(hospital_id, user_id_in_tenant)`.
   - After scrypt password/OTP verification inside that hospital's own DB, the server issues a signed HS256 JWT containing `hospitalId`, `sub`, `role`, `sessionId`, and `jti`.
   - Every authenticated request verifies the JWT AND validates the active non-revoked session row inside that hospital's dedicated DB.
4. **Storage Isolation:** Files are encrypted with AES-256-GCM using a namespace-derived key and written to `<storageDir>/<storage_namespace>/...`. Cross-namespace reads throw and return `404`.
5. **AI & Search Isolation:** Intelligent search, discharge drafting, insurance verification, and admin briefings query only the authenticated hospital's DB and log inside `ai_request_logs` of that DB.
6. **Cross-Hospital Records:** Never merged automatically. Registry table `cross_hospital_consents` provides the explicit auditable consent foundation.

## 2. Two Hospital Deployment Scenarios
- **Scenario A (Standalone HMS):** Hospital uses MediSense end-to-end across all 8 portals.
- **Scenario B (Integrated with Existing HMS):** Modular `hms-integration.service.ts` provides REST/FHIR R4 mapping (`mapPatientToFhirR4`), idempotent `integration_logs`, retry queue, and synthetic simulator mode.

## 3. Central Workflow Engine
Every cross-department event flows through `workflow.service.ts` with statuses:
`pending → accepted → in_progress → completed | rejected | cancelled | requires_review`
Mandatory workflows wired end-to-end:
- **A. Registration:** Reception → Patient ID (dup prevented) → Doctor/Patient access.
- **B. Prescription:** Doctor → Idempotent Rx saved → Patient access + notification + audit.
- **C. Laboratory:** Doctor → Lab → Sample barcode → Unverified result (hidden) → Verification → Encrypted report + Doctor & Patient access.
- **D. Nursing:** Doctor instruction → Nursing → Vitals/Note/MAR → Escalation visible to Doctor.
- **E. Discharge:** Doctor initiates → AI draft (`pending_review`) → Doctor edits & signs (`approved`) → Billing → Insurance → Patient vault.
- **F. Insurance:** Admission + Reports + Discharge + Bill → AI completeness & inconsistency check → Human approval gate → Manual status tracking.
- **G. Returning Patient:** Search/verify phone/ID → Existing hospital record retrieved.
