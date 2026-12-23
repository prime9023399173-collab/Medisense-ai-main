import path from 'node:path';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { env } from '../config/env.js';
import { decryptString, encryptString } from '../security/crypto.js';

export interface QueryResult<T = any> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  readonly dbName: string;
  readonly hospitalId: string;
  query<T = any>(sql: string, params?: any[]): Promise<QueryResult<T>>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

class PGliteDbClient implements DbClient {
  private instance: PGlite;
  public readonly dbName: string;
  public readonly hospitalId: string;

  constructor(instance: PGlite, dbName: string, hospitalId: string) {
    this.instance = instance;
    this.dbName = dbName;
    this.hospitalId = hospitalId;
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<QueryResult<T>> {
    const res = await this.instance.query<T>(sql, params);
    return { rows: res.rows ?? [], rowCount: res.affectedRows ?? (res.rows?.length ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    await this.instance.exec(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    return this.instance.transaction(async (pglTx) => {
      const txClient: DbClient = {
        dbName: this.dbName,
        hospitalId: this.hospitalId,
        query: async <R = any>(sql: string, params: any[] = []) => {
          const res = await pglTx.query<R>(sql, params);
          return { rows: res.rows ?? [], rowCount: res.affectedRows ?? (res.rows?.length ?? 0) };
        },
        exec: async (sql: string) => {
          await pglTx.exec(sql);
        },
        transaction: async <R>(inner: (innerTx: DbClient) => Promise<R>) => inner(txClient),
        close: async () => {},
      };
      return fn(txClient);
    });
  }

  async close(): Promise<void> {
    await this.instance.close();
  }
}

class PostgresPoolClient implements DbClient {
  private pool: pg.Pool;
  public readonly dbName: string;
  public readonly hospitalId: string;

  constructor(pool: pg.Pool, dbName: string, hospitalId: string) {
    this.pool = pool;
    this.dbName = dbName;
    this.hospitalId = hospitalId;
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<QueryResult<T>> {
    const res = await this.pool.query(sql, params);
    return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txClient: DbClient = {
        dbName: this.dbName,
        hospitalId: this.hospitalId,
        query: async <R = any>(sql: string, params: any[] = []) => {
          const res = await client.query(sql, params);
          return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
        },
        exec: async (sql: string) => {
          await client.query(sql);
        },
        transaction: async <R>(inner: (innerTx: DbClient) => Promise<R>) => inner(txClient),
        close: async () => {},
      };
      const result = await fn(txClient);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export interface HospitalRecord {
  id: string;
  code: string;
  name: string;
  city: string | null;
  state: string | null;
  country: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  license_number: string | null;
  hms_mode: 'standalone' | 'integrated';
  status: 'active' | 'suspended' | 'onboarding' | 'offboarded';
  db_name: string;
  db_url_encrypted: string | null;
  db_user: string | null;
  storage_namespace: string;
  ai_external_approved: boolean;
  ai_model_override: string | null;
  settings_json: string;
  is_demo: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Strict Multi-Hospital Tenant Database Manager.
 * Guarantees ONE SEPARATE PostgreSQL database per hospital:
 *   - In `postgres` mode: separate pg.Pool connected to that hospital's dedicated DB + credentials.
 *   - In `pglite` mode: separate PGlite PostgreSQL WASM instance + separate directory per hospital.
 * Registry DB holds NO clinical data.
 */
class TenantManager {
  private registryClient: DbClient | null = null;
  private hospitalClients = new Map<string, DbClient>();
  private hospitalMeta = new Map<string, HospitalRecord>();
  private initPromises = new Map<string, Promise<DbClient>>();
  private customDataDir: string | null = null;

  public configureDataDir(dir: string) {
    this.customDataDir = dir;
  }

  private getDataDir(): string {
    return this.customDataDir || env.dataDir;
  }

  private sanitizeDbIdentifier(id: string): string {
    if (!/^[a-z0-9_]+$/.test(id)) {
      throw new Error(`Invalid hospital database identifier: ${id}`);
    }
    return id;
  }

  public async getRegistryDb(): Promise<DbClient> {
    if (this.registryClient) return this.registryClient;

    if (env.dbMode === 'postgres' && env.registryDatabaseUrl) {
      const pool = new pg.Pool({ connectionString: env.registryDatabaseUrl, max: 10 });
      this.registryClient = new PostgresPoolClient(pool, 'medisense_registry', '__registry__');
    } else {
      const dir = path.join(this.getDataDir(), 'registry_db');
      fs.mkdirSync(dir, { recursive: true });
      const instance = await PGlite.create({ dataDir: dir });
      this.registryClient = new PGliteDbClient(instance, 'medisense_registry', '__registry__');
    }
    return this.registryClient;
  }

  public async getHospitalRecord(hospitalId: string): Promise<HospitalRecord | null> {
    const cached = this.hospitalMeta.get(hospitalId);
    if (cached) return cached;
    const reg = await this.getRegistryDb();
    const res = await reg.query<HospitalRecord>('SELECT * FROM hospitals WHERE id = $1', [hospitalId]);
    const row = res.rows[0] || null;
    if (row) this.hospitalMeta.set(hospitalId, row);
    return row;
  }

  public invalidateHospitalCache(hospitalId: string) {
    this.hospitalMeta.delete(hospitalId);
  }

  public async getHospitalDb(hospitalId: string): Promise<DbClient> {
    if (!hospitalId || hospitalId === '__registry__') {
      throw new Error('Explicit authenticated hospitalId is required for clinical DB access');
    }

    const existing = this.hospitalClients.get(hospitalId);
    if (existing) return existing;

    const inFlight = this.initPromises.get(hospitalId);
    if (inFlight) return inFlight;

    const promise = (async () => {
      const meta = await this.getHospitalRecord(hospitalId);
      if (!meta) {
        throw new Error(`Unknown hospital tenant: ${hospitalId}`);
      }
      if (meta.status === 'offboarded') {
        throw new Error(`Hospital tenant ${hospitalId} is offboarded`);
      }

      const safeDbName = this.sanitizeDbIdentifier(meta.db_name);
      let client: DbClient;

      if (env.dbMode === 'postgres' && meta.db_url_encrypted) {
        const dbUrl = decryptString(meta.db_url_encrypted);
        const pool = new pg.Pool({ connectionString: dbUrl, max: 10 });
        client = new PostgresPoolClient(pool, safeDbName, hospitalId);
      } else {
        // Dedicated isolated PostgreSQL database directory for THIS hospital only
        const hospitalDir = path.join(this.getDataDir(), 'hospitals', safeDbName);
        fs.mkdirSync(hospitalDir, { recursive: true });
        const instance = await PGlite.create({ dataDir: hospitalDir });
        client = new PGliteDbClient(instance, safeDbName, hospitalId);
      }

      this.hospitalClients.set(hospitalId, client);
      this.initPromises.delete(hospitalId);
      return client;
    })();

    this.initPromises.set(hospitalId, promise);
    try {
      return await promise;
    } catch (err) {
      this.initPromises.delete(hospitalId);
      throw err;
    }
  }

  public async listAllHospitals(): Promise<HospitalRecord[]> {
    const reg = await this.getRegistryDb();
    const res = await reg.query<HospitalRecord>('SELECT * FROM hospitals ORDER BY created_at ASC');
    for (const row of res.rows) this.hospitalMeta.set(row.id, row);
    return res.rows;
  }

  public encryptDbUrl(url: string): string {
    return encryptString(url);
  }

  public async closeAll(): Promise<void> {
    for (const client of this.hospitalClients.values()) {
      await client.close().catch(() => {});
    }
    this.hospitalClients.clear();
    this.hospitalMeta.clear();
    this.initPromises.clear();
    if (this.registryClient) {
      await this.registryClient.close().catch(() => {});
      this.registryClient = null;
    }
  }
}

export const tenantManager = new TenantManager();
