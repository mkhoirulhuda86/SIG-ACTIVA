import { WorkspaceFeedback } from './components/ui/workspace-feedback';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[75dvh] max-w-xl flex-col justify-center gap-4 px-4 py-8 sm:px-6">
      <h1 className="text-xl font-semibold">Halaman tidak ditemukan</h1>
      <WorkspaceFeedback
        kind="empty"
        title="Alamat tidak tersedia"
        description="Periksa alamat halaman atau kembali ke Dashboard."
        action={{ label: 'Kembali ke Dashboard', href: '/' }}
      />
    </main>
  );
}
