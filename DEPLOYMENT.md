# MediSense AI — Deployment Guide

## 1. Local Development (Zero Configuration)
Requires Node.js 22+ (tested on Node v24.20.0).
```powershell
cd backend
npm.cmd start   # Auto-migrates & seeds isolated PGlite DBs for Sunrise & Apex

cd frontend
npm.cmd run dev # http://localhost:3000 (proxies /api -> localhost:4000)
```

## 2. Production Deployment (Separate PostgreSQL Databases Per Hospital)

1. Provision PostgreSQL 15/16 server and create:
   - `medisense_registry` (with user `medisense_registry`)
   - `medisense_hosp_<code1>_db` (with dedicated role & password)
   - `medisense_hosp_<code2>_db` (with dedicated role & password)
2. Copy `.env.example` → `.env` and fill in real secrets:
   - `NODE_ENV=production`
   - `DB_MODE=postgres`
   - `REGISTRY_DATABASE_URL=...`
   - `JWT_SECRET=...` (`openssl rand -hex 48`)
   - `ENCRYPTION_KEY=...` (`openssl rand -hex 32`)
   - `OPENROUTER_API_KEY=...` (optional)
   - `AI_ALLOW_EXTERNAL_PHI=false` (leave false until hospital DPA approved)
3. Build frontend (`cd frontend && npm.cmd run build`) and serve `dist/` behind HTTPS reverse proxy (Nginx/Caddy) proxying `/api` to backend port `4000`.
4. Run migrations across registry + all hospital DBs:
   ```bash
   cd backend && npm run migrate
   ```
5. Start backend:
   ```bash
   cd backend && npm run build && node dist/server.js
   ```

## 3. Docker Compose
A starter `docker-compose.yml` is provided for local PostgreSQL + backend orchestration. Add hospital-specific init SQL scripts under `backend/src/db/docker-init/`.

## 4. Backup & Offboarding
- Per-hospital backups: `POST /api/admin/backup` (writes SHA-256 checksummed snapshot to `BACKUP_DIR/<storage_namespace>/`).
- For hospital offboarding: export final backup, revoke all sessions inside the tenant DB, mark `status='offboarded'` in registry, archive encrypted storage vault per legal retention policy, and drop DB credentials.
