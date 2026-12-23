'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { Users, Plus, Edit2, Trash2, Shield, Mail, User, X, Eye, EyeOff, CheckCircle, XCircle, UserCheck, UserX, Crown, LogOut } from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { Separator } from '../components/ui/separator';
import { useRealtimeUpdates } from '@/hooks/useRealtimeUpdates';
import { WorkspaceFeedback } from '../components/ui/workspace-feedback';
import { AdminListingError, useAdminListing } from '@/hooks/useAdminListing';
import SwiperCardCarousel from '../components/SwiperCardCarousel';

const Sidebar = dynamic(() => import('../components/Sidebar'), { ssr: false });
const Header  = dynamic(() => import('../components/Header'),  { ssr: false });

/* ─── Loading Skeleton (inner content only — no sidebar/header wrapper) ─────── */
function SkeletonContent() {
  return (
        <div aria-hidden="true" className="flex-1 p-4 sm:p-6 md:p-8">
          {/* Stat cards */}
          <div className="sk-card grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
            {[1,2,3].map(i => (
              <div key={i} className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex items-center gap-4">
                <div className="h-12 w-12 rounded-xl flex-shrink-0 bg-gray-200 motion-safe:animate-pulse" />
                <div className="space-y-2 flex-1">
                  <div className="h-3 w-24 rounded bg-gray-200 motion-safe:animate-pulse" />
                  <div className="h-7 w-16 rounded bg-gray-300 motion-safe:animate-pulse" />
                </div>
              </div>
            ))}
          </div>
          {/* Action bar */}
          <div className="sk-card flex justify-end mb-4">
            <div className="h-10 w-36 rounded-lg bg-gray-200 motion-safe:animate-pulse" />
          </div>
          {/* Table card */}
          <div className="sk-card bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            <div className="h-11 bg-gradient-to-r from-red-500 to-red-600 flex items-center px-5 gap-2">
              <div className="h-4 w-32 rounded bg-white/30 motion-safe:animate-pulse" />
              <div className="h-5 w-16 rounded-full bg-white/20 motion-safe:animate-pulse ml-auto" />
            </div>
            <div className="p-4 space-y-2.5">
              <div className="flex gap-3 pb-3 border-b border-gray-100">
                {[2,3,2,2,1.5,1.5,1].map((w,i) => (
                  <div key={i} className="h-3 rounded bg-gray-200 motion-safe:animate-pulse" style={{ flex: w }} />
                ))}
              </div>
              {[...Array(7)].map((_,i) => (
                <div key={i} className="flex gap-3 items-center py-1">
                  <div className="flex items-center gap-2" style={{ flex: 2 }}>
                    <div className="h-7 w-7 rounded-full flex-shrink-0 bg-gray-300 motion-safe:animate-pulse" />
                    <div className="h-4 flex-1 rounded bg-gray-200 motion-safe:animate-pulse" />
                  </div>
                  <div className="h-4 rounded bg-gray-200 motion-safe:animate-pulse hidden sm:block" style={{ flex: 3 }} />
                  <div className="h-4 rounded bg-gray-200 motion-safe:animate-pulse" style={{ flex: 2 }} />
                  <div className="h-6 w-20 rounded-full bg-gray-200 motion-safe:animate-pulse" />
                  <div className="h-6 w-14 rounded-full bg-gray-200 motion-safe:animate-pulse" />
                  <div className="h-4 rounded bg-gray-200 motion-safe:animate-pulse hidden md:block" style={{ flex: 1.5 }} />
                  <div className="flex gap-1 justify-center" style={{ flex: 1 }}>
                    <div className="h-7 w-7 rounded-lg bg-gray-200 motion-safe:animate-pulse" />
                    <div className="h-7 w-7 rounded-lg bg-gray-200 motion-safe:animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
  );
}

interface User {
  id: number;
  username: string;
  email: string;
  name: string;
  role: string;
  isApproved: boolean;
  createdAt: string;
  updatedAt: string;
}

interface UserFormData {
  username: string;
  email: string;
  name: string;
  role: string;
  password: string;
}

const ROLES = [
  { value: 'ADMIN_SYSTEM', label: 'Admin System', description: 'Kelola user, data, dan sistem' },
  { value: 'STAFF_ACCOUNTING', label: 'Staff Accounting', description: 'Kelola data, input, update, edit, hapus data, dan generate laporan' },
  { value: 'SUPERVISOR_ACCOUNTING', label: 'Supervisor Accounting', description: 'Monitoring data, review laporan, dan verifikasi hasil pencatatan' },
  { value: 'AUDITOR_INTERNAL', label: 'Auditor Internal', description: 'Akses baca untuk keperluan audit dan penelusuran data historis' },
  { value: 'STAFF_PRODUCTION', label: 'Staff Production', description: 'Mengakses dashboard dan laporan material' },
];

export default function UserManagementPage() {
  const [revokingUser, setRevokingUser] = useState<number | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [formData, setFormData] = useState<UserFormData>({
    username: '',
    email: '',
    name: '',
    role: 'STAFF_ACCOUNTING',
    password: '',
  });
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const modal = useRef<HTMLDialogElement>(null);
  const formErrorRef = useRef<HTMLParagraphElement>(null);
  const readUsers = useCallback(async (signal: AbortSignal): Promise<User[]> => {
    const response = await fetch('/api/users', { signal, cache: 'no-store' });
    if (response.status === 401 || response.status === 403) throw new AdminListingError('access');
    if (!response.ok) throw new AdminListingError('read');
    const data = await response.json();
    if (data?.success !== true || !Array.isArray(data.users)) throw new AdminListingError('read');
    return data.users;
  }, []);
  const { data: snapshot, pending, error: readError, refresh: fetchUsers, updateSnapshot } = useAdminListing(readUsers);
  const users = snapshot ?? [];
  const isLoading = !snapshot && pending && !readError;
  const approved = users.filter(u => u.isApproved).length;
  const stats = { total: users.length, approved, pending: users.length - approved };

  // Keep targeted SSE updates; a partial response is never a full initial list.
  useRealtimeUpdates(['users'], async (_evt, data) => {
    const { id, action } = (data ?? {}) as { id?: number; action?: string };
    if (action === 'delete' && id) {
      updateSnapshot(previous => previous.filter(u => u.id !== id));
      return;
    }
    if (id) {
      try {
        const res = await fetch(`/api/users?id=${id}`, { cache: 'no-store' });
        if (!res.ok) { await fetchUsers(); return; }
        const result = await res.json();
        if (result.success && result.users?.length) {
          const updated = result.users[0];
          updateSnapshot(previous => previous.some(u => u.id === updated.id)
            ? previous.map(u => u.id === updated.id ? updated : u) : [updated, ...previous]);
        }
      } catch { await fetchUsers(); }
      return;
    }
    await fetchUsers();
  });

  useEffect(() => {
    if (showModal && snapshot && modal.current && !modal.current.open) modal.current.showModal();
  }, [showModal, snapshot]);
  useEffect(() => {
    if (showModal && error) formErrorRef.current?.focus();
  }, [error, showModal]);

  const handleOpenModal = (user?: User) => {
    if (user) {
      setIsEditing(true);
      setSelectedUser(user);
      setFormData({
        username: user.username,
        email: user.email,
        name: user.name,
        role: user.role,
        password: '',
      });
    } else {
      setIsEditing(false);
      setSelectedUser(null);
      setFormData({
        username: '',
        email: '',
        name: '',
        role: 'STAFF_ACCOUNTING',
        password: '',
      });
    }
    setError('');
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setIsEditing(false);
    setSelectedUser(null);
    setError('');
    setShowPassword(false);
    modal.current?.close();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    try {
      let response;
      if (isEditing && selectedUser) {
        response = await fetch(`/api/users/${selectedUser.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData),
        });
      } else {
        if (!formData.password) {
          setError('Password harus diisi');
          return;
        }
        response = await fetch('/api/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(formData),
        });
      }

      const data = await response.json();

      if (data.success) {
        setSuccessMessage(isEditing ? 'User berhasil diupdate' : 'User berhasil ditambahkan');
        setTimeout(() => setSuccessMessage(''), 3000);
        handleCloseModal();
        fetchUsers();
      } else {
        setError(data.error || 'Terjadi kesalahan');
      }
    } catch (error) {
      console.error('Error saving user:', error);
      setError('Terjadi kesalahan server');
    }
  };

  const handleDelete = async (userId: number) => {
    if (!confirm('Apakah Anda yakin ingin menghapus user ini?')) {
      return;
    }

    try {
      const response = await fetch(`/api/users/${userId}`, {
        method: 'DELETE',
      });

      const data = await response.json();

      if (data.success) {
        setSuccessMessage('User berhasil dihapus');
        setTimeout(() => setSuccessMessage(''), 3000);
        fetchUsers();
      } else {
        setError(data.error || 'Gagal menghapus user');
        setTimeout(() => setError(''), 3000);
      }
    } catch (error) {
      console.error('Error deleting user:', error);
      setError('Terjadi kesalahan server');
      setTimeout(() => setError(''), 3000);
    }
  };

  const handleRevokeSessions = async (user: User) => {
    if (!confirm(`Akhiri semua sesi aktif ${user.name}? Pengguna harus login kembali.`)) return;
    setRevokingUser(user.id);
    try {
      const response = await fetch(`/api/users/${user.id}/sessions`, {method:'DELETE'});
      const data = await response.json();
      if (!response.ok || !data.success) throw new Error(data.error || 'Gagal mengakhiri sesi');
      setSuccessMessage(`Sesi aktif berhasil dicabut (${data.revoked}).`);
      setTimeout(() => setSuccessMessage(''), 3000);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Gagal mengakhiri sesi');
      setTimeout(() => setError(''), 3000);
    } finally { setRevokingUser(null); }
  };

  const handleApprove = async (userId: number, currentRole: string) => {
    try {
      const response = await fetch(`/api/users/${userId}/approve`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ 
          isApproved: true,
          role: currentRole // Gunakan role yang sudah dipilih admin
        }),
      });

      const data = await response.json();

      if (data.success) {
        setSuccessMessage('User berhasil disetujui');
        setTimeout(() => setSuccessMessage(''), 3000);
        fetchUsers();
      } else {
        setError(data.error || 'Gagal menyetujui user');
        setTimeout(() => setError(''), 3000);
      }
    } catch (error) {
      console.error('Error approving user:', error);
      setError('Terjadi kesalahan server');
      setTimeout(() => setError(''), 3000);
    }
  };

  const getRoleLabel = (roleValue: string) => {
    const role = ROLES.find(r => r.value === roleValue);
    return role ? role.label : roleValue;
  };

  const getRoleBadgeColor = (role: string) => {
    const colors: { [key: string]: string } = {
      'ADMIN_SYSTEM': 'bg-red-100 text-red-700 border-red-200',
      'STAFF_ACCOUNTING': 'bg-blue-100 text-blue-700 border-blue-200',
      'SUPERVISOR_ACCOUNTING': 'bg-purple-100 text-purple-700 border-purple-200',
      'AUDITOR_INTERNAL': 'bg-yellow-100 text-yellow-700 border-yellow-200',
      'STAFF_PRODUCTION': 'bg-green-100 text-green-700 border-green-200',
    };
    return colors[role] || 'bg-gray-100 text-gray-700 border-gray-200';
  };

  // ── Shell — Sidebar is ALWAYS mounted here so it never re-animates ──────────
  return (
    <div className="flex min-h-screen bg-gradient-to-br from-slate-50 to-red-50/30">
      {isMobileSidebarOpen && (
        <div className="fixed inset-0 bg-black/40 z-40 lg:hidden" onClick={() => setIsMobileSidebarOpen(false)} />
      )}
      <div className={`fixed inset-y-0 left-0 z-50 w-64 transform transition-transform duration-300 ease-in-out ${isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}>
        <Sidebar onClose={() => setIsMobileSidebarOpen(false)} />
      </div>
      <div className="flex-1 lg:ml-64 flex flex-col min-h-screen overflow-hidden">
        <Header
          title="User Management"
          subtitle={isLoading ? 'Memuat data…' : 'Kelola pengguna dan hak akses sistem'}
          onMenuClick={() => setIsMobileSidebarOpen(true)}
        />
        {isLoading ? <><div className="px-3 pt-4 sm:px-6" aria-busy="true"><WorkspaceFeedback kind="loading" title="Memuat daftar pengguna…"/></div><SkeletonContent /></> : (

          /* ── Main content ──────────────────────────────────────── */
          <div className="flex-1 p-3 sm:p-4 md:p-8">
            <div className="max-w-7xl mx-auto space-y-4 sm:space-y-6">
          {readError && <WorkspaceFeedback kind="error"
            title={readError === 'access' ? 'Akses daftar pengguna tidak tersedia' : 'Daftar pengguna tidak bisa dimuat'}
            description={readError === 'access' ? 'Pastikan sesi Anda masih aktif dan memiliki hak admin.' :
              snapshot ? 'Menampilkan daftar terakhir yang berhasil dimuat. Perbarui untuk melihat perubahan terbaru.' :
                'Data pengguna belum tersedia. Coba muat ulang tanpa meninggalkan halaman.'}
            action={{ label: 'Coba lagi', onClick: () => void fetchUsers() }}/>}
          {snapshot && <>


          {/* ── Stat Cards ──────────────────────────────────────── */}
          <div>
            <SwiperCardCarousel
              slideClassName="h-full"
              showPagination={false}
              breakpoints={{
                0: { slidesPerView: 1, spaceBetween: 12 },
                640: { slidesPerView: 3, spaceBetween: 16 },
              }}
              items={[
                <div
                  key="stat-total"
                  data-stat-card
                  className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex items-center gap-4 hover:shadow-md transition-shadow"
                >
                  <div className="w-12 h-12 rounded-xl bg-blue-100 flex items-center justify-center flex-shrink-0">
                    <Users size={22} className="text-blue-600" />
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 font-medium">Total User</p>
                    <p className="text-2xl font-bold text-gray-800">{stats.total}</p>
                  </div>
                </div>,
                <div
                  key="stat-approved"
                  data-stat-card
                  className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex items-center gap-4 hover:shadow-md transition-shadow"
                >
                  <div className="w-12 h-12 rounded-xl bg-green-100 flex items-center justify-center flex-shrink-0">
                    <UserCheck size={22} className="text-green-600" />
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 font-medium">User Aktif</p>
                    <p className="text-2xl font-bold text-green-700">{stats.approved}</p>
                  </div>
                </div>,
                <div
                  key="stat-pending"
                  data-stat-card
                  className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex items-center gap-4 hover:shadow-md transition-shadow"
                >
                  <div className="w-12 h-12 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0">
                    <UserX size={22} className="text-amber-600" />
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 font-medium">Pending Approval</p>
                    <p className="text-2xl font-bold text-amber-700">{stats.pending}</p>
                  </div>
                </div>,
              ]}
            />
          </div>

          {/* ── Action Bar ──────────────────────────────────────── */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Crown size={15} className="text-red-400" />
              <span className="hidden sm:inline">Manajemen pengguna &amp; hak akses</span>
            </div>
            <div className="flex flex-wrap gap-2">
            {!readError && <button type="button" onClick={() => void fetchUsers()} disabled={pending}
              className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-3 text-sm font-medium text-card-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
              {pending ? 'Memperbarui…' : 'Perbarui daftar'}
            </button>}
            <button type="button"
              onClick={() => handleOpenModal()}
              className="flex min-h-11 items-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring bg-red-600 hover:bg-red-700 active:scale-95 text-white px-4 py-2.5 rounded-lg shadow-md hover:shadow-lg transition-all font-medium text-sm"
            >
              <Plus size={17} />
              <span className="hidden sm:inline">Tambah User</span>
              <span className="sm:hidden">Tambah</span>
            </button>
            </div>
          </div>

          {/* ── Toast Success ────────────────────────────────────── */}
          {!showModal && error && <WorkspaceFeedback kind="error" title={error}/>}
          {successMessage && (
            <div role="status" className="bg-green-50 border border-green-200 text-green-700 px-4 py-3 rounded-xl text-sm flex items-center gap-2.5 shadow-sm">
              <CheckCircle size={16} className="flex-shrink-0" />
              {successMessage}
            </div>
          )}

          {/* ── Users Table ──────────────────────────────────────── */}
          <div className="bg-white rounded-2xl shadow-md border border-gray-100 overflow-hidden">
            <style jsx>{`
              .table-scrollbar::-webkit-scrollbar { height: 6px; }
              .table-scrollbar::-webkit-scrollbar-track { background: #f1f5f9; border-radius: 4px; }
              .table-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 4px; }
              .table-scrollbar::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
            `}</style>

            {/* Table header strip */}
            <div className="bg-gradient-to-r from-red-600 to-red-700 px-4 sm:px-6 py-3 flex items-center gap-2">
              <Users size={17} className="text-white/80" />
              <span className="text-white font-semibold text-sm">Daftar Pengguna</span>
              <Badge variant="secondary" className="ml-auto bg-white/20 text-white border-0 text-xs">
                {users.length} user
              </Badge>
            </div>

            <div className="overflow-x-auto table-scrollbar focus-visible:outline-2 focus-visible:outline-ring" role="region" aria-label="Tabel pengguna" tabIndex={0}>
              <table className="w-full min-w-[640px]">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th scope="col" className="px-3 md:px-6 py-3 md:py-4 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Username</th>
                    <th scope="col" className="px-3 md:px-6 py-3 md:py-4 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider hidden sm:table-cell">Email</th>
                    <th scope="col" className="px-3 md:px-6 py-3 md:py-4 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Nama</th>
                    <th scope="col" className="px-3 md:px-6 py-3 md:py-4 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Role</th>
                    <th scope="col" className="px-3 md:px-6 py-3 md:py-4 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Status</th>
                    <th scope="col" className="px-3 md:px-6 py-3 md:py-4 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider hidden md:table-cell">Dibuat</th>
                    <th scope="col" className="px-3 md:px-6 py-3 md:py-4 text-center text-xs font-semibold text-gray-500 uppercase tracking-wider">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {users.map((user) => (
                    <tr
                      key={user.id}
                      className="hover:bg-red-50/40 transition-colors"
                    >
                      <td className="px-3 md:px-6 py-3 md:py-4">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-full bg-gradient-to-br from-red-400 to-red-600 flex items-center justify-center flex-shrink-0">
                            <span className="text-white text-xs font-bold">{user.username.charAt(0).toUpperCase()}</span>
                          </div>
                          <span className="text-sm text-gray-800 font-medium">{user.username}</span>
                        </div>
                      </td>
                      <td className="px-3 md:px-6 py-3 md:py-4 text-sm text-gray-500 hidden sm:table-cell">{user.email}</td>
                      <td className="px-3 md:px-6 py-3 md:py-4 text-sm text-gray-700">{user.name}</td>
                      <td className="px-3 md:px-6 py-3 md:py-4">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${getRoleBadgeColor(user.role)}`}>
                          <Shield size={11} />
                          <span className="hidden lg:inline">{getRoleLabel(user.role)}</span>
                          <span className="lg:hidden">{getRoleLabel(user.role).split(' ')[0]}</span>
                        </span>
                      </td>
                      <td className="px-3 md:px-6 py-3 md:py-4">
                        {user.isApproved ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-green-100 text-green-700 border border-green-200">
                            <CheckCircle size={11} />
                            <span>Aktif</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-100 text-amber-700 border border-amber-200">
                            <XCircle size={11} />
                            <span>Pending</span>
                          </span>
                        )}
                      </td>
                      <td className="px-3 md:px-6 py-3 md:py-4 text-sm text-gray-500 hidden md:table-cell">
                        {new Date(user.createdAt).toLocaleDateString('id-ID')}
                      </td>
                      <td className="px-3 md:px-6 py-3 md:py-4">
                        <div className="flex items-center justify-center gap-1.5">
                          {!user.isApproved && (
                            <button
                              onClick={() => handleApprove(user.id, user.role)}
                              className="inline-flex min-h-11 min-w-11 items-center justify-center focus-visible:outline-2 focus-visible:outline-ring text-green-600 hover:bg-green-100 rounded-lg transition-colors"
                              aria-label={`Setujui pengguna ${user.name}`} title="Setujui"
                            >
                              <CheckCircle size={16} />
                            </button>
                          )}
                          <button
                            onClick={() => handleOpenModal(user)}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center focus-visible:outline-2 focus-visible:outline-ring text-blue-600 hover:bg-blue-100 rounded-lg transition-colors"
                            aria-label={`Edit pengguna ${user.name}`} title="Edit"
                          >
                            <Edit2 size={16} />
                          </button>
                          <button
                            onClick={() => handleRevokeSessions(user)}
                            disabled={revokingUser !== null}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center focus-visible:outline-2 focus-visible:outline-ring text-amber-700 hover:bg-amber-100 rounded-lg transition-colors disabled:opacity-50"
                            aria-label={`Akhiri seluruh sesi pengguna ${user.name}`} title="Akhiri seluruh sesi"
                          >
                            <LogOut size={16} />
                          </button>
                          <button
                            onClick={() => handleDelete(user.id)}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center focus-visible:outline-2 focus-visible:outline-ring text-red-500 hover:bg-red-100 rounded-lg transition-colors"
                            aria-label={`Hapus pengguna ${user.name}`} title="Hapus"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {users.length === 0 && !readError && (
                    <tr>
                      <td colSpan={7} className="px-6 py-16 text-center text-gray-400 text-sm">
                        Belum ada data pengguna.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          </>}
        </div>

        {/* ── Modal ────────────────────────────────────────────────── */}
        {showModal && snapshot && (
          <dialog ref={modal} onClose={handleCloseModal} aria-labelledby="user-editor-title"
            className="m-auto w-[min(94vw,48rem)] max-h-[90dvh] rounded-2xl border border-border bg-card text-card-foreground shadow-2xl backdrop:bg-black/60">
            <div>

              {/* Modal Header */}
              <div className="bg-gradient-to-r from-red-600 to-red-700 px-5 sm:px-6 py-4 sm:py-5 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center">
                    {isEditing ? <Edit2 size={16} className="text-white" /> : <Plus size={16} className="text-white" />}
                  </div>
                  <h2 id="user-editor-title" className="text-base sm:text-lg md:text-xl font-bold text-white">
                    {isEditing ? 'Edit User' : 'Tambah User Baru'}
                  </h2>
                </div>
                <button
                  type="button" aria-label="Tutup formulir pengguna" onClick={handleCloseModal}
                  className="min-h-11 min-w-11 text-white hover:bg-white/10 rounded-full focus-visible:outline-2 focus-visible:outline-white"
                >
                  <X size={20} />
                </button>
              </div>

              <Separator />

              {/* Modal Body */}
              <div className="overflow-y-auto" style={{ maxHeight: 'calc(90vh - 148px)' }}>
                <form onSubmit={handleSubmit} className="p-4 sm:p-6 bg-gray-50/50">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5 mb-5">
                    {/* Username */}
                    <div data-field>
                      <label htmlFor="user-field-username" className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
                        Username <span className="text-red-500 normal-case">*</span>
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                          <User size={15} className="text-gray-400" />
                        </div>
                        <input
                          type="text"
                          id="user-field-username" value={formData.username}
                          onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                          className="w-full pl-9 pr-3 py-2.5 bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/50 focus:border-red-400 text-sm transition-all shadow-sm"
                          placeholder="Masukkan username"
                          required
                        />
                      </div>
                    </div>

                    {/* Email */}
                    <div data-field>
                      <label htmlFor="user-field-email" className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
                        Email <span className="text-red-500 normal-case">*</span>
                      </label>
                      <div className="relative">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                          <Mail size={15} className="text-gray-400" />
                        </div>
                        <input
                          type="email"
                          id="user-field-email" value={formData.email}
                          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                          className="w-full pl-9 pr-3 py-2.5 bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/50 focus:border-red-400 text-sm transition-all shadow-sm"
                          placeholder="Masukkan email"
                          required
                        />
                      </div>
                    </div>

                    {/* Nama */}
                    <div className="md:col-span-2" data-field>
                      <label htmlFor="user-field-name" className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
                        Nama Lengkap <span className="text-red-500 normal-case">*</span>
                      </label>
                      <input
                        type="text"
                        id="user-field-name" value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        className="w-full px-3 py-2.5 bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/50 focus:border-red-400 text-sm transition-all shadow-sm"
                        placeholder="Masukkan nama lengkap"
                        required
                      />
                    </div>

                    {/* Role */}
                    <div className="md:col-span-2" data-field>
                      <label htmlFor="user-field-role" className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
                        Role <span className="text-red-500 normal-case">*</span>
                      </label>
                      <select
                        id="user-field-role" value={formData.role}
                        onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                        className="w-full px-3 py-2.5 bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/50 focus:border-red-400 text-sm transition-all shadow-sm"
                        required
                      >
                        {ROLES.map((role) => (
                          <option key={role.value} value={role.value}>
                            {role.label} — {role.description}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Password */}
                    <div className="md:col-span-2" data-field>
                      <label htmlFor="user-field-password" className="block text-xs font-semibold text-gray-600 mb-1.5 uppercase tracking-wide">
                        Password{' '}
                        {isEditing
                          ? <span className="text-gray-400 font-normal normal-case text-xs">(kosongkan jika tidak ingin mengubah)</span>
                          : <span className="text-red-500 normal-case">*</span>
                        }
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          id="user-field-password" value={formData.password}
                          onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                          className="w-full pr-11 px-3 py-2.5 bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500/50 focus:border-red-400 text-sm transition-all shadow-sm"
                          placeholder={isEditing ? 'Opsional' : 'Minimal 6 karakter'}
                          required={!isEditing}
                        />
                        <button
                          type="button"
                          aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'} aria-pressed={showPassword}
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute inset-y-0 right-0 min-h-11 min-w-11 flex justify-center items-center text-gray-500 hover:text-gray-700 focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Error */}
                  {error && (
                    <p ref={formErrorRef} tabIndex={-1} role="alert" className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm mb-5 flex items-center gap-2 focus:outline-2 focus:outline-ring">
                      <XCircle size={15} className="flex-shrink-0" />
                      {error}
                    </p>
                  )}

                  {/* Footer Buttons */}
                  <Separator className="mb-4" />
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={handleCloseModal}
                      className="flex-1 min-h-11 px-4 py-2.5 focus-visible:outline-2 focus-visible:outline-ring border border-gray-200 text-gray-600 rounded-lg hover:bg-gray-100 transition-colors font-medium text-sm"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      className="flex-1 min-h-11 px-4 py-2.5 focus-visible:outline-2 focus-visible:outline-ring bg-red-600 hover:bg-red-700 text-white rounded-lg transition-all font-medium shadow-md hover:shadow-lg text-sm active:scale-95"
                    >
                      {isEditing ? 'Update User' : 'Tambah User'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </dialog>
        )}
          </div>
        )}
      </div>
    </div>
  );
}
