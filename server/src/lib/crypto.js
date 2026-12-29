import crypto from 'node:crypto';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { config } from '../config.js';

// OWASP Password Storage Cheat Sheet: Argon2id, m=19 MiB, t=2, p=1 (minimum recommended).
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 /* Argon2id */ };

export const hashPassword = (pw) => argonHash(pw, ARGON);
export async function verifyPassword(hash, pw) {
  try { return await argonVerify(hash, pw); } catch { return false; }
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Password policy: min 8 chars, at least one letter and one digit; not the username. */
export function passwordProblem(pw, username = '') {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password kam se kam 8 akshar ka ho';
  if (pw.length > 128) return 'Password bahut lamba hai';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password mein akshar aur number dono hon';
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return 'Password mein username na rakhein';
  return null;
}

function key() {
  const k = Buffer.from(config.encryptionKey || '', 'hex');
  if (k.length !== 32) throw new Error('ENCRYPTION_KEY (64 hex chars) is required for encryption');
  return k;
}

/** AES-256-GCM. Output: iv(12) | tag(16) | ciphertext */
export function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(Buffer.isBuffer(plain) ? plain : Buffer.from(String(plain), 'utf8')), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
export function decrypt(buf) {
  const b = Buffer.from(buf);
  const d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
