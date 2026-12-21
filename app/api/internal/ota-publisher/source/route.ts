import { serveOtaPublisherSource } from '@/lib/desktop-agent/ota-publisher-source-relay.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export function GET(request: Request) {
  return serveOtaPublisherSource(request, { env: process.env });
}
