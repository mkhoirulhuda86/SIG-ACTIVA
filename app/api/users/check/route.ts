import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/api-auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAdmin(request);
    if ('error' in auth) return auth.error;
    const clientIp = getClientIp(request);
    const ipRateLimit = await checkRateLimit(`users-check:uid:${auth.user.uid}:ip:${clientIp}`, 10, 60_000);
    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        { error: 'Terlalu banyak request. Coba lagi sebentar.' },
        { status: 429, headers: { 'Retry-After': String(ipRateLimit.retryAfterSec) } }
      );
    }

    const { email } = await request.json();

    if (typeof email !== 'string' || !email || email.length > 320) {
      return NextResponse.json(
        { error: 'Email diperlukan' },
        { status: 400 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        username: true,
        email: true,
        name: true,
        role: true,
        emailVerified: true,
        isApproved: true,
        createdAt: true,
      },
    });

    if (!user) return NextResponse.json({error:'User tidak ditemukan'}, {status:404});
    return NextResponse.json({
      success:true,
      user:{emailVerified:user.emailVerified,isApproved:user.isApproved},
      status:{
        emailVerified:user.emailVerified?'✅ Terverifikasi':'❌ Belum terverifikasi',
        isApproved:user.isApproved?'✅ Disetujui':'❌ Belum disetujui',
        canLogin:user.emailVerified&&user.isApproved?'✅ Bisa login':'❌ Belum bisa login',
      }
    }, {headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    console.error('Check user error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
