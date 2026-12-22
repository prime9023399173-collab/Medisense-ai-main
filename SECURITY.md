# MediSense AI — Security & Privacy Architecture

> **Compliance Notice:** MediSense AI implements compliance-oriented engineering controls designed to support future legal/regulatory audits (e.g., HIPAA, DPDP Act 2023, ISO 27001). It does **not** automatically claim legal or regulatory certification.

## Implemented Controls
1. **Separate Database Per Hospital:** Physical/logical DB isolation eliminates single-query multi-tenant leakage bugs.
2. **Server-Side Tenant Verification:** `requireAuth` ignores untrusted frontend hospital IDs and rejects spoofed `X-Hospital-Id` headers with `403`.
3. **Password & OTP Security:** Passwords hashed via Node `crypto.scryptSync` with random 16-byte salt and `timingSafeEqual` verification. OTP codes are SHA-256 hashed with 5-minute expiry and max 5 attempts.
4. **JWT & Revocable Sessions:** HS256 JWT (`jose`) paired with server-side `sessions` table lookup on every request so logout/remote revocation takes effect immediately.
5. **Least-Privilege RBAC:**
   - Reception: demographics & scheduling only (no clinical notes or document downloads).
   - Admin: operations, staff, beds, audit, backups (no unrestricted doctor chart endpoint).
   - Billing: invoices & payments (cannot modify clinical records or prescriptions).
   - Lab: unverified results stay strictly hidden from patients until verification approval.
   - Insurance: human approval required before claim submission.
6. **Private Encrypted Document Storage:** AES-256-GCM encryption at rest with namespace-derived keys, path-traversal protection, no public URLs, `Cache-Control: no-store`, and `X-Content-Type-Options: nosniff`.
7. **Patient Local Storage Encryption:** Client-side Web Crypto AES-256-GCM encrypted IndexedDB scoped per `(hospitalId, userId)` with explicit notice that browser storage is non-permanent.
8. **Audit Logging:** Hash-chained (`prev_hash` → `entry_hash` SHA-256) audit entries per hospital DB. Passwords, tokens, secrets, OTPs, and API keys are automatically redacted.
9. **AI Privacy & Safety:**
   - OpenRouter API keys stay strictly backend-only.
   - External PHI transmission is **blocked** unless BOTH `AI_ALLOW_EXTERNAL_PHI=true` AND `hospitals.ai_external_approved=true` (or synthetic demo hospital).
   - AI cannot diagnose independently, prescribe medication, approve discharge, sign documents, or approve insurance claims.
10. **HTTP Hardening:** Security headers (`X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`), configurable CORS, sliding-window rate limiter, and generic error messages without stack traces.

## Production Hardening Checklist
- Configure strong `JWT_SECRET` (96 hex chars) and `ENCRYPTION_KEY` (64 hex chars) via secrets manager.
- Enforce HTTPS/TLS termination at reverse proxy (Nginx/Caddy/ALB) with HSTS.
- Use dedicated PostgreSQL role credentials per hospital DB.
- Replace in-memory rate limiter and SSE hub with Redis for multi-node deployments.
- Enable automated encrypted off-site backups and periodic restore drills.
