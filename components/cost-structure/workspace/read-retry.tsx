'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { WorkspaceFeedback } from '@/app/components/ui/workspace-feedback';

export function CostReadRetry({ title, description }: { title: string; description: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  if (pending) return <WorkspaceFeedback kind="loading" title="Memuat ulang data…" />;
  return <WorkspaceFeedback kind="error" title={title} description={description}
    action={{ label: 'Coba lagi', onClick: () => startTransition(() => router.refresh()) }} />;
}
