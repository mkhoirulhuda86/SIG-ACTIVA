import { verifyActiveSessionToken } from '@/lib/server-session';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionCookieName } from '@/lib/session';

export async function GET(request: NextRequest) {
  const token = request.cookies.get(getSessionCookieName())?.value;
  const session = await verifyActiveSessionToken(token);

  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401, headers:{'Cache-Control':'private, no-store'} });
  }

  return NextResponse.json({
    authenticated: true,
    user: {
      id: session.uid,
      role: session.role,
      name: session.name,
    },
  }, {headers:{'Cache-Control':'private, no-store'}});
}
