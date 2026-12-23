import crypto from 'node:crypto';
import { env } from '../config/env.js';

function deriveKey(purpose: string): Buffer {
  return crypto.createHash('sha256').update(`${env.encryptionKeyHex}:${purpose}`).digest();
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function hashToken(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function encryptBuffer(plaintext: Buffer, purpose = 'documents'): Buffer {
  const key = deriveKey(purpose);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('MSENC1'), iv, tag, encrypted]);
}

export function decryptBuffer(payload: Buffer, purpose = 'documents'): Buffer {
  const magic = payload.subarray(0, 6).toString('ascii');
  if (magic !== 'MSENC1') throw new Error('Invalid encrypted payload format');
  const iv = payload.subarray(6, 18);
  const tag = payload.subarray(18, 34);
  const ciphertext = payload.subarray(34);
  const key = deriveKey(purpose);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptString(plaintext: string): string {
  return encryptBuffer(Buffer.from(plaintext, 'utf8'), 'secrets').toString('base64');
}

export function decryptString(ciphertextB64: string): string {
  return decryptBuffer(Buffer.from(ciphertextB64, 'base64'), 'secrets').toString('utf8');
}

export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 999999));
}
