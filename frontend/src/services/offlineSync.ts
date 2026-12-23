/**
 * Modular Encrypted Patient Local Storage & Offline Sync Layer.
 * - Uses Web Crypto AES-256-GCM encryption before writing to IndexedDB.
 * - Stores strictly scoped per (hospitalId, userId) so data NEVER mixes across hospitals or accounts.
 * - Explicitly handles browser storage restrictions/evictions (does NOT falsely guarantee permanent storage).
 * - Designed so Web, PWA, and future React Native / mobile clients share the exact same `/api/patient/sync` contract.
 */

const DB_NAME = 'medisense_encrypted_vault_v1';
const STORE_NAME = 'records';
const QUEUE_STORE = 'pending_sync';

export interface EncryptedVaultMeta {
  available: boolean;
  lastSyncedAt: string | null;
  syncVersion: number;
  pendingCount: number;
  encrypted: boolean;
  storageNotice: string;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB unavailable in this browser context'));
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      if (!db.objectStoreNames.contains(QUEUE_STORE)) db.createObjectStore(QUEUE_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local vault'));
  });
}

async function deriveLocalKey(scopeKey: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseMaterial = await crypto.subtle.digest('SHA-256', enc.encode(`medisense-local:${scopeKey}`));
  return crypto.subtle.importKey('raw', baseMaterial, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function saveEncryptedSnapshot(
  hospitalId: string,
  userId: string,
  payload: unknown,
  syncVersion: number
): Promise<EncryptedVaultMeta> {
  const scope = `${hospitalId}::${userId}`;
  try {
    const db = await openVaultDb();
    const key = await deriveLocalKey(scope);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

    const record = {
      iv: Array.from(iv),
      cipher: Array.from(new Uint8Array(cipher)),
      syncVersion,
      savedAt: new Date().toISOString(),
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, scope);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();

    return {
      available: true,
      lastSyncedAt: record.savedAt,
      syncVersion,
      pendingCount: 0,
      encrypted: true,
      storageNotice: 'Encrypted local cache enabled (AES-256-GCM). Browser storage may be cleared by OS/user; hospital retains official records.',
    };
  } catch {
    return {
      available: false,
      lastSyncedAt: null,
      syncVersion,
      pendingCount: 0,
      encrypted: false,
      storageNotice: 'Offline browser storage restricted or unavailable. Records load directly from the hospital server.',
    };
  }
}

export async function loadEncryptedSnapshot<T = any>(
  hospitalId: string,
  userId: string
): Promise<{ data: T; syncVersion: number; savedAt: string } | null> {
  const scope = `${hospitalId}::${userId}`;
  try {
    const db = await openVaultDb();
    const record: any = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(scope);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record) return null;

    const key = await deriveLocalKey(scope);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
      key,
      new Uint8Array(record.cipher)
    );
    return {
      data: JSON.parse(new TextDecoder().decode(plain)) as T,
      syncVersion: record.syncVersion || 1,
      savedAt: record.savedAt,
    };
  } catch {
    return null;
  }
}

export async function clearEncryptedSnapshot(hospitalId: string, userId: string): Promise<void> {
  const scope = `${hospitalId}::${userId}`;
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(scope);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // ignore
  }
}
