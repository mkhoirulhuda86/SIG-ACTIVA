import { securityEvent } from '@/lib/security-events';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { createSessionToken, getSessionCookieName, getSessionMaxAgeSeconds } from '@/lib/session';

export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request);
    const ipRateLimit = await checkRateLimit(`login:ip:${clientIp}`, 10, 60_000);
    if (!ipRateLimit.allowed) {
      securityEvent('login-rate-limited');
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan login. Coba lagi sebentar.' },
        {
          status: 429,
          headers: { 'Retry-After': String(ipRateLimit.retryAfterSec) },
        }
      );
    }

    const { email, password } = await request.json();

    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password || email.length > 320 || password.length > 1024) {
      return NextResponse.json(
        { error: 'Email dan password harus diisi' },
        { status: 400 }
      );
    }

    // Find user by email
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      securityEvent('login-denied');
      return NextResponse.json(
        { error: 'Email atau password salah' },
        { status: 401 }
      );
    }

    // Verify credentials before disclosing account state. Login must never
    // approve accounts or mark their email verified; explicit admin/verification flows own that.
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      securityEvent('login-denied');
      return NextResponse.json({ error: 'Email atau password salah' }, { status: 401 });
    }

    // Enforce explicit email verification
    if (!user.emailVerified) {
      securityEvent('login-denied', user.id);
      return NextResponse.json(
        { error: 'Email Anda belum diverifikasi. Silakan cek email untuk link verifikasi.' },
        { status: 403 }
      );
    }

    // Enforce explicit admin approval
    if (!user.isApproved) {
      securityEvent('login-denied', user.id);
      return NextResponse.json(
        { error: 'Akun Anda belum disetujui oleh Admin System. Silakan hubungi administrator.' },
        { status: 403 }
      );
    }

    const token = await createSessionToken({
      uid: user.id,
      role: user.role,
      name: user.name,
    });

    // Return user data (excluding password)
    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
      },
    });
    response.cookies.set({
      name: getSessionCookieName(),
      value: token,
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: getSessionMaxAgeSeconds(),
    });
    securityEvent('login-success', user.id);
    return response;
  } catch {
    securityEvent('login-error');
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
