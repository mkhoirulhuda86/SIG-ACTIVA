'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { WorkspaceFeedback } from './components/ui/workspace-feedback';

export default function AppError({ reset }: { reset: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  return (
    <main className="mx-auto flex min-h-[75dvh] max-w-xl flex-col justify-center gap-4 px-4 py-8 sm:px-6">
      <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold">Halaman belum dapat dibuka</h1>
      <WorkspaceFeedback
        kind="error"
        title="Halaman gagal dimuat"
        description="Coba lagi untuk memuat halaman yang sama."
        action={{ label: 'Coba lagi', onClick: reset }}
      />
      <Link href="/" className="inline-flex min-h-11 w-fit items-center rounded-md px-2 text-sm text-primary underline focus-visible:ring-2 focus-visible:ring-ring">
        Kembali ke Dashboard
      </Link>
    </main>
  );
}
