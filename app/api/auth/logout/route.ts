import { securityEvent } from '@/lib/security-events';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionCookieName, verifySessionToken } from '@/lib/session';

export async function POST(request: NextRequest) {
  const session = await verifySessionToken(request.cookies.get(getSessionCookieName())?.value);
  if (session) securityEvent('logout', session.uid);
  const response = NextResponse.json({ success: true });
  response.cookies.set({
    name: getSessionCookieName(),
    value: '',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: new Date(0),
  });
  return response;
}
