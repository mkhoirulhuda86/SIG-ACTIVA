import Link from 'next/link';
import { AlertCircle, Inbox, LoaderCircle } from 'lucide-react';
import { Button } from './button';
import { cn } from '@/lib/utils';

type Props = {
  kind: 'loading' | 'empty' | 'error';
  title: string;
  description?: string;
  className?: string;
  action?: { label: string; href: string } | { label: string; onClick: () => void };
};

/** Empty is meaningful only after a successful read. */
export function WorkspaceFeedback({ kind, title, description, className, action }: Props) {
  const Icon = kind === 'error' ? AlertCircle : kind === 'loading' ? LoaderCircle : Inbox;

  return (
    <div className={cn('flex flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground sm:flex-row sm:items-center sm:p-5', kind === 'error' && 'border-destructive/50', className)}>
      <div role={kind === 'error' ? 'alert' : 'status'} className="flex min-w-0 flex-1 items-start gap-3">
        <Icon aria-hidden="true" className={cn('mt-0.5 size-5 shrink-0', kind === 'error' ? 'text-destructive' : 'text-muted-foreground', kind === 'loading' && 'motion-safe:animate-spin')} />
        <div className="min-w-0 space-y-1">
          <p className="break-words text-sm font-semibold">{title}</p>
          {description && <p className="break-words text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      {action && ('href' in action ? (
        <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
          <Link href={action.href}>{action.label}</Link>
        </Button>
      ) : (
        <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" onClick={action.onClick}>
          {action.label}
        </Button>
      ))}
    </div>
  );
}
