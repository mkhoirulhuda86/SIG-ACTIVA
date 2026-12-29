import { securityEvent } from '@/lib/security-events';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionCookieName } from '@/lib/session';
import { revokeSessionToken } from '@/lib/server-session';

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  if ((origin && origin !== request.nextUrl.origin) || (site && site !== 'same-origin' && site !== 'none')) {
    return NextResponse.json({error:'Invalid origin'}, {status:403});
  }
  try {
    const uid = await revokeSessionToken(request.cookies.get(getSessionCookieName())?.value);
    if (uid) securityEvent('logout', uid);
    const response = NextResponse.json({ success: true }, {headers:{'Cache-Control':'private, no-store'}});
    response.cookies.set({
      name: getSessionCookieName(), value: '', httpOnly: true, sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production', path: '/', expires: new Date(0),
    });
    return response;
  } catch {
    return NextResponse.json({error:'Logout belum berhasil. Silakan coba lagi.'}, {status:503,headers:{'Cache-Control':'private, no-store'}});
  }
}
