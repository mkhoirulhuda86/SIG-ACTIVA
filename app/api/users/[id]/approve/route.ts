import { securityEvent } from '@/lib/security-events';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { broadcast } from '@/lib/sse';
import { requireAdmin } from '@/lib/api-auth';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAdmin(request);
    if ('error' in auth) return auth.error;

    const { id } = await params;
    const userId = parseInt(id);
    const body = await request.json();
    const { isApproved, role } = body;

    if (!userId) {
      return NextResponse.json(
        { error: 'User ID is required' },
        { status: 400 }
      );
    }

    // Update user approval status and role
    // Ketika admin approve, otomatis verifikasi email juga
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        isApproved: isApproved,
        role: role || 'STAFF_ACCOUNTING',
        emailVerified: isApproved ? true : undefined, // Auto verify email when approved
        verificationToken: isApproved ? null : undefined, // Clear token when approved
      },
      select: {
        id: true,
        username: true,
        email: true,
        name: true,
        role: true,
        isApproved: true,
        emailVerified: true,
      },
    });

    securityEvent('account-authorization-changed', auth.user.uid, user.id);
    broadcast('users', { id: userId }, { roles: ['ADMIN_SYSTEM'] });
    return NextResponse.json({
      success: true,
      user,
    });
  } catch (error) {
    console.error('Error approving user:', error);
    return NextResponse.json(
      { error: 'Failed to approve user' },
      { status: 500 }
    );
  }
}
