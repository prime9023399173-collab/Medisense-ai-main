# MediSense AI — Integrations & Standards

## 1. OpenRouter Central AI Engine
- **Location:** `backend/src/services/ai.service.ts`
- **Mode:** Backend-only (`OPENROUTER_API_KEY` never sent to browser).
- **Default Behavior:** Synthetic deterministic demo mode whenever `OPENROUTER_API_KEY` is empty.
- **Privacy Guard:** Real hospital PHI is NEVER transmitted externally unless both `AI_ALLOW_EXTERNAL_PHI=true` (env) AND `hospitals.ai_external_approved=true` (DB).
- **Supported Tasks:**
  - `discharge_draft` (Doctor discharge drafting — always `pending_review`)
  - `insurance_verify` (Claim completeness, missing docs, inconsistency detection, checklist)
  - `document_classify` / `document_summarize`
  - `intelligent_search` (hospital-isolated)
  - `admin_summary` (aggregated non-PHI briefing)

## 2. Existing HMS Integration Layer (Scenario B)
- **Location:** `backend/src/services/hms-integration.service.ts`, `backend/src/routes/integration.routes.ts`
- **Standards Readiness:**
  - FHIR R4 `Patient` mapping endpoint implemented: `GET /api/integrations/fhir/Patient/:id`
  - Modular REST adapter structure & HL7/FHIR integration types stored in `integrations` table
  - Idempotent event logging via `integration_logs.idempotency_key`
  - Manual retry endpoint: `POST /api/integrations/logs/:logId/retry`
- **Synthetic Simulator:** `POST /api/integrations/:id/simulate-sync` tests outbound sync flows without pretending to call a live third-party HMS.

## 3. Not Yet Connected (Require External Vendor Accounts)
- Live SMS / OTP provider (e.g., MSG91, Twilio)
- Live Insurer / TPA claim submission APIs (manual authorized status updates are implemented instead)
- Live HL7 v2 MLLP listener / external FHIR server OAuth2 sync
- Managed object storage (S3/GCS/Azure Blob) with KMS encryption
