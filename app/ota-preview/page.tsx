import { notFound } from 'next/navigation';
import { isExactOtaPreview, isOtaPreviewLocked } from '@/lib/desktop-agent/ota-stage-safety.mjs';
import OtaOwnerPreviewClient from './OtaOwnerPreviewClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Uji OTA SIG Activa', referrer: 'no-referrer' as const, robots: { index: false, follow: false } };

export default function OtaOwnerPreviewPage() {
  if (!isExactOtaPreview(process.env) || isOtaPreviewLocked(process.env) ||
      process.env.DESKTOP_AGENT_OTA_OWNER_LINK_ENABLED !== '1') notFound();
  return <OtaOwnerPreviewClient />;
}
