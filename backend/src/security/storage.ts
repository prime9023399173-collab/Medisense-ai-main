import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { decryptBuffer, encryptBuffer, generateId, sha256Hex } from './crypto.js';

function sanitizeSegment(seg: string): string {
  const cleaned = seg.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('/') || cleaned.includes('\\')) {
    throw new Error('Invalid storage path segment');
  }
  return cleaned;
}

export interface StoredObjectMeta {
  storageKey: string;
  sha256Hash: string;
  sizeBytes: number;
}

/**
 * Private encrypted document storage partitioned strictly by hospital namespace.
 * Files are NEVER served via public URLs. Access requires authenticated server-side RBAC.
 */
export class HospitalStorageService {
  private baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = baseDir || env.storageDir;
  }

  public configureBaseDir(dir: string) {
    this.baseDir = dir;
  }

  private resolveSafePath(storageNamespace: string, storageKey: string): string {
    const safeNs = sanitizeSegment(storageNamespace);
    if (!storageKey.startsWith(`${safeNs}/`)) {
      throw new Error('Cross-hospital storage namespace violation blocked');
    }
    const nsRoot = path.resolve(this.baseDir, safeNs);
    const target = path.resolve(this.baseDir, storageKey);
    if (!target.startsWith(nsRoot + path.sep)) {
      throw new Error('Path traversal blocked');
    }
    return target;
  }

  public saveEncrypted(storageNamespace: string, originalFilename: string, content: Buffer): StoredObjectMeta {
    const safeNs = sanitizeSegment(storageNamespace);
    const safeName = sanitizeSegment(originalFilename).slice(0, 80);
    const fileId = `${generateId('obj')}_${safeName}.enc`;
    const storageKey = `${safeNs}/${fileId}`;
    const fullPath = this.resolveSafePath(safeNs, storageKey);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const encrypted = encryptBuffer(content, `doc:${safeNs}`);
    fs.writeFileSync(fullPath, encrypted, { mode: 0o600 });
    return {
      storageKey,
      sha256Hash: sha256Hex(content),
      sizeBytes: content.length,
    };
  }

  public readDecrypted(storageNamespace: string, storageKey: string): Buffer {
    const safeNs = sanitizeSegment(storageNamespace);
    const fullPath = this.resolveSafePath(safeNs, storageKey);
    if (!fs.existsSync(fullPath)) {
      throw new Error('Document object not found');
    }
    const encrypted = fs.readFileSync(fullPath);
    return decryptBuffer(encrypted, `doc:${safeNs}`);
  }

  public deleteObject(storageNamespace: string, storageKey: string): void {
    const safeNs = sanitizeSegment(storageNamespace);
    const fullPath = this.resolveSafePath(safeNs, storageKey);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  }
}

export const storageService = new HospitalStorageService();
