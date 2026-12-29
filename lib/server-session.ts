import { prisma } from '@/lib/prisma';
import { createSessionToken, verifySessionToken } from '@/lib/session';

type Account = { id: number; role: string; name: string; password: string };
type ActiveAccount = { id: number; role: string; name: string };

/** Bind each issued grant to current credentials under the account row lock.
 * A concurrent credential change either precedes issuance (reject) or revokes it. */
export async function issueActiveSession(user: Account) {
  const token = await createSessionToken({ uid: user.id, role: user.role, name: user.name });
  const session = await verifySessionToken(token);
  if (!session) throw new Error('Session creation failed');
  const expires = new Date(session.exp * 1000);
  const rows = await prisma.$transaction(async (tx) => {
    const inserted = await tx.$queryRaw<{id: string}[]>`
      WITH account AS (
        SELECT id FROM public.users WHERE id = ${user.id}
          AND password = ${user.password} AND role::text = ${user.role}
          AND "isApproved" AND "emailVerified" FOR UPDATE
      )
      INSERT INTO public.auth_sessions (id, "userId", "expiresAt")
      SELECT ${session.sid}::uuid, id, ${expires} FROM account RETURNING id
    `;
    if (inserted.length === 1) {
      await tx.$executeRaw`DELETE FROM public.auth_sessions WHERE "userId" = ${user.id} AND "expiresAt" <= now()`;
    }
    return inserted;
  });
  return rows.length === 1 ? token : null;
}

/** Server-side authorization: signed identity plus a non-expired persisted grant. */
export async function verifyActiveSessionToken(token?: string | null) {
  const session = await verifySessionToken(token);
  if (!session) return null;
  try {
    const rows = await prisma.$queryRaw<ActiveAccount[]>`
      SELECT u.id, u.role::text AS role, u.name
      FROM public.auth_sessions s JOIN public.users u ON u.id = s."userId"
      WHERE s.id = ${session.sid}::uuid AND u.id = ${session.uid}
        AND s."expiresAt" > now() AND u."isApproved" AND u."emailVerified"
        AND u.role::text = ${session.role}
    `;
    if (rows.length !== 1) return null;
    return { ...session, name: rows[0].name };
  } catch {
    console.error('[session] Account validation unavailable');
    return null;
  }
}

export async function revokeSessionToken(token?: string | null) {
  const session = await verifySessionToken(token);
  if (!session) return null;
  await prisma.$executeRaw`DELETE FROM public.auth_sessions WHERE id = ${session.sid}::uuid AND "userId" = ${session.uid}`;
  return session.uid;
}

export async function revokeAllUserSessions(uid: number) {
  return prisma.$executeRaw`DELETE FROM public.auth_sessions WHERE "userId" = ${uid}`;
}
