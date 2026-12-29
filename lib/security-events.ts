type SecurityEvent =
  | 'login-success'
  | 'login-denied'
  | 'login-rate-limited'
  | 'login-error'
  | 'logout'
  | 'account-authorization-changed';

/** Minimal structured runtime event; no identity strings, passwords, tokens,
 * request bodies, IP addresses, accounting data or raw exception objects. */
export function securityEvent(event: SecurityEvent, actorId?: number, targetId?: number) {
  const safeId = (value?: number) => Number.isSafeInteger(value) && Number(value) > 0 ? value : undefined;
  console.info(JSON.stringify({
    kind: 'security',
    event,
    timestamp: new Date().toISOString(),
    actorId: safeId(actorId),
    targetId: safeId(targetId),
  }));
}
