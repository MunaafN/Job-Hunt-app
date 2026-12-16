import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

let cachedKey = null;

function getEncryptionKey() {
  if (cachedKey) return cachedKey;

  let secret = process.env.ENCRYPTION_KEY || process.env.APP_PASSWORD || '';
  if (!secret) {
    if (process.env.VERCEL) {
      // /var/task is read-only on Vercel; derive from Turso token or project ID if ENCRYPTION_KEY is unset
      secret = process.env.TURSO_AUTH_TOKEN || process.env.VERCEL_PROJECT_ID || 'vercel-default-session-key';
    } else {
      // Local fallback key stored in data/.secret.key (never committed)
      const dataDir = path.resolve(process.cwd(), 'data');
      const keyFile = path.join(dataDir, '.secret.key');
      if (fs.existsSync(keyFile)) {
        secret = fs.readFileSync(keyFile, 'utf8').trim();
      } else {
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
        secret = crypto.randomBytes(32).toString('hex');
        fs.writeFileSync(keyFile, secret, { mode: 0o600 });
      }
    }
  }

  cachedKey = crypto.scryptSync(secret, 'job-hunt-at-rest-v1', 32);
  return cachedKey;
}

export function encryptText(plainText) {
  if (plainText === null || plainText === undefined || plainText === '') return plainText;
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptText(stored) {
  if (!stored || typeof stored !== 'string') return stored;
  if (!stored.startsWith('enc:v1:')) {
    // Backward compatibility for unencrypted legacy rows
    return stored;
  }
  const parts = stored.split(':');
  if (parts.length !== 5) throw new Error('Malformed encrypted payload');
  const iv = Buffer.from(parts[2], 'base64');
  const tag = Buffer.from(parts[3], 'base64');
  const data = Buffer.from(parts[4], 'base64');
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function timingSafeCompare(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function signSessionId(sessionId) {
  const key = getEncryptionKey();
  const sig = crypto.createHmac('sha256', key).update(String(sessionId)).digest('base64url');
  return `${sessionId}.${sig}`;
}

export function verifySessionId(signedValue) {
  if (!signedValue || typeof signedValue !== 'string') return null;
  const idx = signedValue.lastIndexOf('.');
  if (idx <= 0) return null;
  const sid = signedValue.slice(0, idx);
  const expected = signSessionId(sid);
  if (!timingSafeCompare(signedValue, expected)) return null;
  return sid;
}

export function verifyResumeMagicBytes(buffer, filename = '', mime = '') {
  if (!buffer || buffer.length < 4) return { ok: false, reason: 'File is empty or corrupted.' };
  const lower = String(filename).toLowerCase();
  const isPdf = lower.endsWith('.pdf') || mime === 'application/pdf';
  const isDocx =
    lower.endsWith('.docx') ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  if (isPdf) {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      return { ok: false, reason: 'Invalid PDF file signature (magic bytes mismatch).' };
    }
    return { ok: true };
  }

  if (isDocx) {
    const isZip = buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
    if (!isZip) {
      return { ok: false, reason: 'Invalid DOCX file signature (expected ZIP container).' };
    }
    return { ok: true };
  }

  return { ok: false, reason: 'Only PDF and DOCX files are supported.' };
}
