import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { sendVerificationEmail } from '@/lib/email';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

// No public response differentiates an existing account from a new request.
const accepted = () => NextResponse.json({success:true,message:'Jika pengajuan valid, instruksi verifikasi akan dikirim. Jika sudah memiliki akun, silakan masuk atau hubungi admin.'},{headers:{'Cache-Control':'private, no-store'}});
export async function POST(request: NextRequest) {
  try {
    const clientIp = getClientIp(request);
    const ipRateLimit = await checkRateLimit(`register:ip:${clientIp}`, 5, 60_000);
    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan registrasi. Coba lagi sebentar.' },
        {
          status: 429,
          headers: { 'Retry-After': String(ipRateLimit.retryAfterSec) },
        }
      );
    }

    const { username, email, password, name } = await request.json();

    if ([username,email,password,name].some(v=>typeof v!=='string'||!v) || username.length>100 || email.length>320 || password.length>1024 || name.length>200) {
      return NextResponse.json(
        { error: 'Semua field harus diisi' },
        { status: 400 }
      );
    }

    // Validasi format email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json(
        { error: 'Format email tidak valid' },
        { status: 400 }
      );
    }

    // Minimal 8 char, at least 1 uppercase, 1 lowercase, 1 number
    const strongPasswordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
    if (!strongPasswordRegex.test(password)) {
      return NextResponse.json(
        { error: 'Password minimal 8 karakter dan harus mengandung huruf besar, huruf kecil, serta angka' },
        { status: 400 }
      );
    }

    // Calculate the same password hash for new/duplicate submissions; unique
    // constraints handle concurrent registrations without disclosing existence.
    const hashedPassword = await bcrypt.hash(password, 12);

    // Generate verification token
    const verificationToken = crypto.randomBytes(32).toString('hex');

    // Create user with default role STAFF_ACCOUNTING and isApproved = false
    await prisma.user.create({
      data: {
        username,
        email,
        password: hashedPassword,
        name,
        role: 'STAFF_ACCOUNTING',
        isApproved: false, // Menunggu approval admin
        emailVerified: false, // Menunggu verifikasi email
        verificationToken,
      },
    });

    // Send verification email
    await sendVerificationEmail(email, verificationToken, name);

    return accepted();
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return accepted();
    console.error('Registration failed');
    return NextResponse.json(
      { error: 'Terjadi kesalahan server' },
      { status: 500 }
    );
  }
}
