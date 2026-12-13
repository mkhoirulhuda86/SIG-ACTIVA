'use client';

import { useLinkStatus } from 'next/link';
import { createPortal } from 'react-dom';
import { WorkspaceLoadingStatus } from './ui/workspace-route-loading';

/** Next owns the pending state; there is no timer or pathname bookkeeping. */
export default function SidebarLinkLoading() {
  const { pending } = useLinkStatus();
  if (!pending || typeof document === 'undefined') return null;

  // The mobile drawer closes at navigation start. Keep a pending notice
  // visible outside its transformed/hidden subtree, without moving focus.
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[100] flex justify-center px-4" data-sig-route-pending>
      <WorkspaceLoadingStatus className="rounded-full border bg-card px-3 py-2 text-card-foreground shadow-sm" title="Membuka halaman…" />
    </div>,
    document.body,
  );
}
