import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tenantManager, type DbClient } from './tenant-manager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_ROOT = path.join(__dirname, 'migrations');

async function applyDirectoryMigrations(db: DbClient, kind: 'registry' | 'hospital'): Promise<string[]> {
  const dir = path.join(MIGRATIONS_ROOT, kind);
  if (!fs.existsSync(dir)) return [];

  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(64) PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedRes = await db.query<{ version: string }>('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.version));

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    await db.exec(sql);
    await db.query('INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING', [version]);
    newlyApplied.push(version);
  }
  return newlyApplied;
}

export async function migrateRegistry(): Promise<string[]> {
  const reg = await tenantManager.getRegistryDb();
  return applyDirectoryMigrations(reg, 'registry');
}

export async function migrateHospital(hospitalId: string): Promise<string[]> {
  const db = await tenantManager.getHospitalDb(hospitalId);
  const applied = await applyDirectoryMigrations(db, 'hospital');
  const reg = await tenantManager.getRegistryDb();
  for (const version of applied) {
    await reg.query(
      `INSERT INTO tenant_migrations (id, hospital_id, version, status)
       VALUES ($1, $2, $3, 'applied')
       ON CONFLICT (hospital_id, version) DO UPDATE SET status = 'applied', applied_at = NOW()`,
      [`${hospitalId}:${version}`, hospitalId, version]
    );
  }
  return applied;
}

export async function migrateAllHospitals(): Promise<Record<string, string[]>> {
  const report: Record<string, string[]> = {};
  report.__registry__ = await migrateRegistry();
  const hospitals = await tenantManager.listAllHospitals();
  for (const h of hospitals) {
    if (h.status === 'offboarded') continue;
    report[h.id] = await migrateHospital(h.id);
  }
  return report;
}
