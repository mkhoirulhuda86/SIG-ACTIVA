import { otaProfile } from './lib/desktop-agent/ota-environment.mjs';
import { NextRequest, NextResponse } from 'next/server';
import { getSessionCookieName, verifySessionToken } from '@/lib/session';
import { canReadHpp, isHppPath, canManageHpp, HPP_MANAGE_ROUTE } from '@/lib/hpp/access';

const PUBLIC_PAGE_PATHS = ['/login', '/register', '/verify-email'];
const PUBLIC_API_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/verify-email',
  '/api/auth/logout',
  '/api/users/check',
];
const ADMIN_PAGE_PATHS = ['/admin/desktop-agents', '/user-management', '/security-status', '/debug-user'];
const FINANCE_API_PREFIXES = ['/api/accrual', '/api/prepaid', '/api/fluktuasi', '/api/material-data', '/api/balance-monitoring'];
const FINANCE_READ_ROLES = [
  'ADMIN_SYSTEM',
  'STAFF_ACCOUNTING',
  'SUPERVISOR_ACCOUNTING',
  'AUDITOR_INTERNAL',
  'STAFF_PRODUCTION',
];
const FINANCE_WRITE_ROLES = ['ADMIN_SYSTEM', 'STAFF_ACCOUNTING'];
const POST_READ_LIKE_PATHS = ['/api/fluktuasi/analyze', '/api/fluktuasi/chat', '/api/fluktuasi/download'];

function applySecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  const isProduction = process.env.NODE_ENV === 'production';
  const scriptSrc = isProduction
    ? "script-src 'self' 'unsafe-inline';"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval';";
  response.headers.set(
    'Content-Security-Policy',
    `default-src 'self'; img-src 'self' data: blob:; ${scriptSrc} style-src 'self' 'unsafe-inline'; connect-src 'self' https: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none';`
  );
  return response;
}

function isPublicPage(pathname: string): boolean {
  return PUBLIC_PAGE_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

function isPublicApi(pathname: string): boolean {
  return PUBLIC_API_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

function startsWithPath(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function isFinanceApi(pathname: string): boolean {
  return FINANCE_API_PREFIXES.some((path) => startsWithPath(pathname, path));
}

function isPostReadLike(pathname: string): boolean {
  return POST_READ_LIKE_PATHS.some((path) => startsWithPath(pathname, path));
}

function isAdminPage(pathname: string): boolean {
  return ADMIN_PAGE_PATHS.some((path) => startsWithPath(pathname, path));
}

function isUnsafeMethod(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}

function hasValidSameOrigin(request: NextRequest): boolean {
  const expectedOrigin = request.nextUrl.origin;
  const originHeader = request.headers.get('origin');
  const refererHeader = request.headers.get('referer');
  const secFetchSite = request.headers.get('sec-fetch-site');
  const isBrowserRequest = secFetchSite !== null;

  if (!originHeader && !refererHeader) {
    // Browser write requests should always carry Origin/Referer.
    // Non-browser clients may omit both and are handled by auth/rate-limit controls.
    return !isBrowserRequest;
  }

  if (originHeader && originHeader !== expectedOrigin) return false;

  if (refererHeader) {
    try {
      const refererOrigin = new URL(refererHeader).origin;
      if (refererOrigin !== expectedOrigin) return false;
    } catch {
      return false;
    }
  }

  return true;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const method = request.method.toUpperCase();

  // OTA uses a shared default-off exact machine path. Handlers independently
  // deny all traffic until a reviewed store is bound and the single paired device authenticates.
  if (pathname === '/api/desktop-agent/ota' || pathname === '/api/desktop-agent/ota/artifact' || pathname === '/api/desktop-agent/ota/enroll') {
    const profile = otaProfile(process.env);
    const allowed = profile?.origin === request.nextUrl.origin && method === 'POST';
    return applySecurityHeaders(allowed ? NextResponse.next() :
      NextResponse.json({error:'OTA Production belum tersedia.'},{status:404,headers:{'Cache-Control':'private, no-store'}}));
  }

  // Upload-only release: agent routes are opt-in, independent of HPP Excel import.
  if (process.env.NEXT_PUBLIC_HPP_AGENT_ENABLED !== 'true') {
    if (startsWithPath(pathname, '/api/desktop-agent') || startsWithPath(pathname, '/api/hpp/sync')) {
      return applySecurityHeaders(NextResponse.json({ error: 'SAP Sync belum diaktifkan' }, { status: 404 }));
    }
    if (startsWithPath(pathname, '/hpp-cost-intelligence/sap-sync')) {
      return applySecurityHeaders(NextResponse.redirect(new URL('/hpp-cost-intelligence', request.url)));
    }
  }

  // This exact machine endpoint performs its own bearer authentication; all other APIs retain session checks.
  if ((pathname === '/api/settlement-pilot/agent' || pathname === '/api/settlement-actual/agent') && method === 'POST') {
    // Exact route only. The handler enforces the exact environment and paired device bearer.
    return applySecurityHeaders(NextResponse.next());
  }
  if ((pathname === '/api/desktop-agent' || pathname === '/api/desktop-agent/sap-login') && method === 'POST') {
    return applySecurityHeaders(NextResponse.next());
  }

  // Exact maintenance endpoint authenticates independently with a constant-time CRON_SECRET check.
  if (pathname === '/api/balance-monitoring/maintenance' && method === 'GET') return applySecurityHeaders(NextResponse.next());

  // The publisher uses a distinct machine credential, verified by this exact handler.
  if (pathname === '/api/internal/ota-publisher/source') {
    const allowed = process.env.VERCEL_ENV === 'production' &&
      process.env.SIG_OTA_PUBLISHER_RELAY === '1' && method === 'GET' &&
      request.nextUrl.origin === 'https://sigactiva.vercel.app';
    return applySecurityHeaders(allowed ? NextResponse.next() :
      NextResponse.json({reason:'OTA_RELAY_NOT_AVAILABLE'}, {status:404,headers:{'Cache-Control':'private, no-store'}}));
  }

  const token = request.cookies.get(getSessionCookieName())?.value;
  const session = await verifySessionToken(token);
  const isAuthenticated = Boolean(session);

  if (isApi && !isPublicApi(pathname) && !isAuthenticated) {
    return applySecurityHeaders(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    );
  }

  if (isApi && ((pathname.startsWith('/api/users') && pathname !== '/api/users/check') || startsWithPath(pathname, '/api/admin/desktop-agents'))) {
    if (!session || session.role !== 'ADMIN_SYSTEM') {
      return applySecurityHeaders(
        NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      );
    }
  }

  if (isApi && isFinanceApi(pathname)) {
    const isReadRequest =
      method === 'GET' ||
      method === 'HEAD' ||
      method === 'OPTIONS' ||
      (method === 'POST' && isPostReadLike(pathname));

    if (!session) {
      return applySecurityHeaders(
        NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      );
    }

    const allowedRoles = isReadRequest ? FINANCE_READ_ROLES : FINANCE_WRITE_ROLES;
    if (!allowedRoles.includes(session.role)) {
      return applySecurityHeaders(
        NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      );
    }
  }

  if (isApi && isAuthenticated && isUnsafeMethod(method) && !hasValidSameOrigin(request)) {
    return applySecurityHeaders(
      NextResponse.json({ error: 'Invalid origin' }, { status: 403 })
    );
  }

  if (!isApi && !isPublicPage(pathname) && !isAuthenticated) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', pathname);
    return applySecurityHeaders(NextResponse.redirect(loginUrl));
  }

  if (!isApi && isPublicPage(pathname) && isAuthenticated) {
    return applySecurityHeaders(NextResponse.redirect(new URL('/', request.url)));
  }

  // HPP navigation visibility is not an authorization boundary. Check the signed session here.
  if (!isApi && isHppPath(pathname) && !canReadHpp(session?.role)) {
    return applySecurityHeaders(NextResponse.redirect(new URL('/', request.url)));
  }

  if (!isApi && (startsWithPath(pathname, HPP_MANAGE_ROUTE) || startsWithPath(pathname, '/hpp-cost-intelligence/sap-sync')) && !canManageHpp(session?.role)) {
    return applySecurityHeaders(NextResponse.redirect(new URL('/hpp-cost-intelligence', request.url)));
  }

  if (!isApi && startsWithPath(pathname, '/balance-monitoring') && !FINANCE_WRITE_ROLES.includes(session?.role ?? '')) {
    return applySecurityHeaders(NextResponse.redirect(new URL('/', request.url)));
  }

  if (!isApi && isAdminPage(pathname)) {
    if (!session || session.role !== 'ADMIN_SYSTEM') {
      return applySecurityHeaders(NextResponse.redirect(new URL('/', request.url)));
    }
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|.*\\.png|.*\\.svg|.*\\.jpg|.*\\.jpeg|.*\\.gif|.*\\.webp|.*\\.ico|.*\\.css|.*\\.js).*)'],
};
