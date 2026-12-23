import { NextResponse } from 'next/server';

export function createCspNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
}

export function contentSecurityPolicy(nonce: string): string {
  const development = process.env.NODE_ENV === 'development';
  // Self-hosted static scripts/workers and GSAP style attributes remain compatible.
  // Only script execution is nonce-restricted; never allow arbitrary inline scripts.
  const scriptSrc = `script-src 'self' 'nonce-${nonce}'${development ? " 'unsafe-eval'" : ''};`;
  return `default-src 'self'; img-src 'self' data: blob:; ${scriptSrc} script-src-attr 'none'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; connect-src 'self' https: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none';`;
}

export function applySecurityHeaders(response: NextResponse, nonce = createCspNonce()): NextResponse {
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.headers.set('Content-Security-Policy', contentSecurityPolicy(nonce));
  return response;
}
