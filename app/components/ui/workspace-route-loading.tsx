import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export function WorkspaceLoadingStatus({ title, className }: { title: string; className?: string }) {
  return (
    <div role="status" className={cn('flex min-w-0 items-center gap-2 text-sm font-semibold', className)}>
      <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-primary motion-safe:animate-spin" />
      <span>{title}</span>
    </div>
  );
}

/** Fallback for initial route loading, not for refreshes with usable data. */
export function WorkspaceRouteLoading({ title = 'Memuat halaman…' }: { title?: string }) {
  return (
    <main className="min-h-dvh bg-background p-4 sm:p-8">
      <div className="mx-auto max-w-5xl space-y-4 rounded-xl border bg-card p-4 text-card-foreground sm:p-6">
        <WorkspaceLoadingStatus title={title} />
        <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
          <div className="h-4 w-1/3 rounded-md bg-muted" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-16 rounded-lg bg-muted" />)}
          </div>
          <div className="h-36 rounded-lg bg-muted" />
        </div>
      </div>
    </main>
  );
}
