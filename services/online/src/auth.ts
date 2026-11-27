// Identidad de invitado: un nombre y un token firmado (HMAC). Sin contraseñas ni datos personales.
// El token es lo único que hace falta para volver a una sala tras una caída de conexión.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Identity {
  id: string;
  name: string;
}

export function loadSecret(env: string | undefined, file: string): string {
  if (env && env.length >= 16) return env;
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const secret = randomBytes(32).toString('hex');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest('base64url');

export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  return /^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,19}$/u.test(name) ? name : null;
}

export function issueToken(secret: string, name: string, id: string = randomBytes(8).toString('hex')): { token: string } & Identity {
  const payload = b64(JSON.stringify({ id, name }));
  return { token: `${payload}.${sign(secret, payload)}`, id, name };
}

export function verifyToken(secret: string, token: unknown): Identity | null {
  if (typeof token !== 'string' || token.length > 300) return null;
  const [payload, mac] = token.split('.');
  if (!payload || !mac) return null;
  const expected = sign(secret, payload);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<Identity>;
    const name = cleanName(parsed.name);
    return typeof parsed.id === 'string' && /^[0-9a-f]{16}$/.test(parsed.id) && name ? { id: parsed.id, name } : null;
  } catch {
    return null;
  }
}
