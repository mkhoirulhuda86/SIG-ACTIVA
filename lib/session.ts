const SESSION_COOKIE_NAME = 'sigactiva_session';
const DEFAULT_SESSION_MAX_AGE_SECONDS = 60 * 60 * 8; // 8 hours
const SESSION_ROLES = new Set(['ADMIN_SYSTEM', 'STAFF_ACCOUNTING', 'SUPERVISOR_ACCOUNTING', 'AUDITOR_INTERNAL', 'STAFF_PRODUCTION']);

type SessionPayload = {
  sid: string;
  uid: number;
  role: string;
  name: string;
  exp: number;
};

function getSessionSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (secret) return secret;

  if (process.env.NODE_ENV === 'development') {
    return 'dev-insecure-secret-change-this';
  }

  throw new Error('AUTH_SECRET is required outside local development');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = `${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;

  let diff = 0;
  for (let i = 0; i < left.length; i += 1) {
    diff |= left[i] ^ right[i];
  }

  return diff === 0;
}

async function sign(data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(getSessionSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return bytesToBase64Url(new Uint8Array(signature));
}

export async function createSessionToken(
  payload: Omit<SessionPayload, 'exp' | 'sid'> & { sid?: string },
  maxAgeSeconds = DEFAULT_SESSION_MAX_AGE_SECONDS
): Promise<string> {
  const fullPayload: SessionPayload = {
    ...payload,
    sid: payload.sid ?? crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + maxAgeSeconds,
  };

  const encodedPayload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(fullPayload)));
  const signature = await sign(encodedPayload);
  return `${encodedPayload}.${signature}`;
}

export async function verifySessionToken(token?: string | null): Promise<SessionPayload | null> {
  if (!token || token.length > 4096) return null;
  const segments = token.split('.');
  if (segments.length !== 2) return null;
  const [encodedPayload, providedSignature] = segments;
  if (!/^[A-Za-z0-9_-]+$/.test(encodedPayload) || !/^[A-Za-z0-9_-]{43}$/.test(providedSignature)) return null;

  try {
    const expectedSignature = await sign(encodedPayload);
    const providedSignatureBytes = base64UrlToBytes(providedSignature);
    const expectedSignatureBytes = base64UrlToBytes(expectedSignature);

    if (!constantTimeEqual(providedSignatureBytes, expectedSignatureBytes)) return null;

    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(encodedPayload))
    ) as SessionPayload;

    if (!payload || !Number.isSafeInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (typeof payload.sid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(payload.sid)) return null;
    if (!Number.isSafeInteger(payload.uid) || payload.uid <= 0 || !SESSION_ROLES.has(payload.role) || typeof payload.name !== 'string') return null;

    return payload;
  } catch {
    return null;
  }
}

export function getSessionCookieName(): string {
  return SESSION_COOKIE_NAME;
}

export function getSessionMaxAgeSeconds(): number {
  return DEFAULT_SESSION_MAX_AGE_SECONDS;
}
