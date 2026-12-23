import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  const rootEnvPath = path.resolve(process.cwd(), '..', '.env');
  for (const p of [envPath, rootEnvPath]) {
    if (fs.existsSync(p)) {
      const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq > 0) {
          const key = trimmed.slice(0, eq).trim();
          const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
          if (!(key in process.env)) process.env[key] = val;
        }
      }
      break;
    }
  }
}

loadDotEnv();

const dataRoot = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), '.data'));

// Generate ephemeral local dev secrets if not provided — NEVER commit real secrets
const devSecretSeed = path.join(dataRoot, '.dev_keys.json');
function getOrCreateDevSecrets(): { jwtSecret: string; encryptionKey: string } {
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.JWT_SECRET || !process.env.ENCRYPTION_KEY) {
      throw new Error('Production requires explicit JWT_SECRET and ENCRYPTION_KEY environment variables');
    }
    return { jwtSecret: process.env.JWT_SECRET, encryptionKey: process.env.ENCRYPTION_KEY };
  }
  if (process.env.JWT_SECRET && process.env.ENCRYPTION_KEY) {
    return { jwtSecret: process.env.JWT_SECRET, encryptionKey: process.env.ENCRYPTION_KEY };
  }
  try {
    fs.mkdirSync(dataRoot, { recursive: true });
    if (fs.existsSync(devSecretSeed)) {
      const parsed = JSON.parse(fs.readFileSync(devSecretSeed, 'utf8'));
      if (parsed.jwtSecret && parsed.encryptionKey) return parsed;
    }
    const created = {
      jwtSecret: process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex'),
      encryptionKey: process.env.ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex'),
    };
    fs.writeFileSync(devSecretSeed, JSON.stringify(created), { mode: 0o600 });
    return created;
  } catch {
    return {
      jwtSecret: process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex'),
      encryptionKey: process.env.ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex'),
    };
  }
}

const secrets = getOrCreateDevSecrets();

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',
  dbMode: (process.env.DB_MODE || 'pglite') as 'pglite' | 'postgres',
  registryDatabaseUrl: process.env.REGISTRY_DATABASE_URL || '',
  dataDir: dataRoot,
  storageDir: path.resolve(process.env.STORAGE_DIR || path.join(dataRoot, 'storage')),
  backupDir: path.resolve(process.env.BACKUP_DIR || path.join(dataRoot, 'backups')),
  jwtSecret: secrets.jwtSecret,
  jwtIssuer: process.env.JWT_ISSUER || 'medisense-ai',
  jwtExpiresInSeconds: Number(process.env.JWT_EXPIRES_IN_SECONDS || 60 * 60 * 12),
  encryptionKeyHex: secrets.encryptionKey,
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173').split(',').map((s) => s.trim()),
  openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openRouterBaseUrl: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
  openRouterModel: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
  aiAllowExternalPhi: process.env.AI_ALLOW_EXTERNAL_PHI === 'true',
  demoMode: process.env.DEMO_MODE !== 'false',
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 300),
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000),
};
