import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/api-auth';
import { revokeAllUserSessions } from '@/lib/server-session';
import { securityEvent } from '@/lib/security-events';

export async function DELETE(request: NextRequest, {params}: {params: Promise<{id:string}>}) {
  if (request.headers.get('origin') !== request.nextUrl.origin) return NextResponse.json({error:'Invalid origin'},{status:403});
  const auth = await requireAdmin(request);
  if ('error' in auth) return auth.error;
  const {id} = await params;
  const uid = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(uid) || uid <= 0 || uid > 2147483647) return NextResponse.json({error:'User ID tidak valid'},{status:400});
  try {
    const count = await revokeAllUserSessions(uid);
    securityEvent('account-authorization-changed',auth.user.uid,uid);
    return NextResponse.json({success:true,revoked:count},{headers:{'Cache-Control':'private, no-store'}});
  } catch {
    return NextResponse.json({error:'Pencabutan sesi gagal'},{status:503});
  }
}
