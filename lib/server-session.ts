import { prisma } from '@/lib/prisma';
import { verifySessionToken } from '@/lib/session';

/** Server-side authorization: a signed cookie alone is not proof of current access. */
export async function verifyActiveSessionToken(token?: string | null) {
  const session = await verifySessionToken(token);
  if (!session) return null;
  try {
    const user = await prisma.user.findUnique({
      where: { id: session.uid },
      select: { id: true, role: true, name: true, isApproved: true, emailVerified: true },
    });
    if (!user?.isApproved || !user.emailVerified || user.role !== session.role) return null;
    return { ...session, name: user.name };
  } catch {
    // Never grant access when account status cannot be verified.
    console.error('[session] Account validation unavailable');
    return null;
  }
}
