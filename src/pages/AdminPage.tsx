/**
 * src/pages/AdminPage.jsx
 *
 * Bagian yang dimodifikasi: fungsi massResetAllPasswords dan komponen
 * UI yang berhubungan dengan Mass Reset Password.
 *
 * PERBAIKAN dari versi sebelumnya:
 *   - Mengembalikan pemanggilan ke Edge Function via supabase.functions.invoke()
 *     (sebelumnya: supabase.rpc() yang tergantung pada permission DB yang
 *      sering bertabrakan di berbagai migrasi)
 *   - UI feedback yang detail: progress per-user, tombol WA per-user
 *   - Error handling berlapis: network error, auth error, partial failure
 *   - Loading state yang benar (tidak terkunci jika terjadi exception)
 *
 * CATATAN INTEGRASI:
 *   File ini merupakan PATCH untuk AdminPage.jsx yang sudah ada.
 *   Salin & ganti seluruh section "MASS RESET" dari komponen AdminPage
 *   dengan kode di bawah. Import yang sudah ada tidak perlu diubah.
 * ------------------------------------------------------------------
 */

import React, { useState, useEffect, useCallback } from 'react';
import { supabase as supabaseTyped } from '../lib/supabase';
const supabase = supabaseTyped as any;
import { useAuth } from '../contexts/AuthContext';
import {
  Settings, Save, Database, KeyRound, MessageCircle,
  CheckCircle2, XCircle, AlertTriangle, Loader2, Eye, EyeOff,
  RefreshCw, ClipboardCopy, SkipForward, Users, Download, RotateCcw, Trash2,
  Edit2, Check, X, Search, FileSpreadsheet,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/ui/Pagination';

// ── Konstanta ────────────────────────────────────────────────────────────────
const CONFIG_GROUPS = {
  'Pendaftaran Baru':    ['reg_open_date', 'reg_close_date'],
  'Daftar Ulang':        ['rereg_open_date', 'rereg_close_date', 'rereg_tahun'],
  'Opt-in Misa Harian':  ['window_optin_harian_start', 'window_optin_harian_end'],
  'Penjadwalan':         ['prioritas_sma_smk_interval', 'max_hari_tanpa_jadwal', 'latihan_jam_default'],
  'Tukar Jadwal':        ['swap_expire_hours'],
  'Suspend':             ['max_absen_before_suspend', 'suspend_duration_days'],
  'Liturgi':             ['gcatholic_url'],
};

const ROLES = [
  'Administrator', 'Pengurus', 'Pelatih', 'Misdinar_Aktif', 'Misdinar_Retired',
];

// ── Helpers ──────────────────────────────────────────────────────────────────
function getSalam() {
  const h = new Date(new Date().getTime() + 7 * 3600 * 1000).getUTCHours();
  if (h >= 5  && h < 11) return 'pagi';
  if (h >= 11 && h < 15) return 'siang';
  if (h >= 15 && h < 19) return 'sore';
  return 'malam';
}

function buildWAMsg(user: any, password: string) {
  return encodeURIComponent(
    `Selamat ${getSalam()}, ${user.nama || user.nickname}!\n\n` +
    `Berikut akun SIGMA Misdinar Kristus Raja Solo Baru kamu:\n` +
    `👤 Username : ${user.nickname}\n` +
    `🔑 Password : ${password}\n` +
    `🔗 Link     : sigma-krsoba.vercel.app\n\n` +
    `Mohon segera login dan ganti password dengan yang mudah kamu ingat namun kuat.\n` +
    `Gunakan dengan bijak dan penuh tanggung jawab.\n\n` +
    `Berkah Dalem 🙏`
  );
}

function openWA(user: any, password: string) {
  const raw = (user.hp_ortu || user.hp_anak || '').replace(/\D/g, '');
  if (!raw) {
    toast.error(`Nomor HP ${user.nama || user.nickname} tidak tersedia`);
    return;
  }
  const phone = raw.startsWith('0') ? '62' + raw.slice(1) : raw;
  const url   = `https://wa.me/${phone}?text=${buildWAMsg(user, password)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

// ── Komponen: Badge status per-user ─────────────────────────────────────────
function ResultBadge({ result }: { result: any }) {
  if (result.skipped) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-yellow-600 bg-yellow-50 px-2 py-0.5 rounded-full">
        <SkipForward size={11} /> Dilewati
      </span>
    );
  }
  if (result.ok) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-50 px-2 py-0.5 rounded-full">
        <CheckCircle2 size={11} /> Berhasil
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs text-red-700 bg-red-50 px-2 py-0.5 rounded-full">
      <XCircle size={11} /> Gagal
    </span>
  );
}

// ── Komponen: Tabel hasil mass reset ────────────────────────────────────────
function MassResetResultsTable({ results }: { results: any[] }) {
  if (!results.length) return null;

  const success = results.filter((r) => r.ok).length;
  const skipped = results.filter((r) => r.skipped).length;
  const failed  = results.filter((r) => !r.ok && !r.skipped).length;

  function exportExcel() {
    const rows = results
      .filter((r) => r.ok)
      .map((r, i) => ({
        'No':            i + 1,
        'Nama Panggilan': r.nama || '',
        'Nickname':      r.nickname || '',
        'Lingkungan':    r.lingkungan || '',
        'HP Ortu':       r.hp_ortu || '',
        'HP Anak':       r.hp_anak || '',
        'Password Baru': r.password || '',
      }));

    if (!rows.length) return;
    const esc = (v: any) => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const headers = Object.keys(rows[0]);
    let html = `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>
<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:11px;">
<thead><tr>${headers.map(h => `<th style="background:#eee;font-weight:bold;">${esc(h)}</th>`).join('')}</tr></thead>
<tbody>${rows.map(row => `<tr>${headers.map(h => `<td>${esc((row as any)[h])}</td>`).join('')}</tr>`).join('')}</tbody>
</table></body></html>`;
    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = `mass_reset_${new Date().toISOString().slice(0,10)}.xls`; a.click();
    URL.revokeObjectURL(url);
    toast.success('File Excel berhasil diunduh');
  }

  return (
    <div className="mt-4 rounded-xl border border-gray-200 overflow-hidden">
      {/* Ringkasan + Export */}
      <div className="bg-gray-50 px-4 py-3 flex items-center justify-between border-b border-gray-200">
        <div className="flex flex-wrap items-center gap-4 text-sm font-medium">
          <span className="flex items-center gap-1.5 text-gray-700">
            <Users size={14} /> Total: {results.length}
          </span>
          <span className="flex items-center gap-1.5 text-green-700">
            <CheckCircle2 size={14} /> Sukses: {success}
          </span>
          <span className="flex items-center gap-1.5 text-yellow-600">
            <SkipForward size={14} /> Dilewati: {skipped}
          </span>
          <span className="flex items-center gap-1.5 text-red-700">
            <XCircle size={14} /> Gagal: {failed}
          </span>
        </div>
        {success > 0 && (
          <button
            onClick={exportExcel}
            className="shrink-0 inline-flex items-center gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg transition-colors font-medium"
          >
            <Download size={13} /> Export Excel
          </button>
        )}
      </div>

      {/* Tabel */}
      <div className="overflow-x-auto max-h-96 overflow-y-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-white border-b border-gray-200 z-10">
            <tr className="text-left text-xs text-gray-500 uppercase tracking-wide">
              <th className="px-4 py-2 font-medium">Nama</th>
              <th className="px-4 py-2 font-medium">Lingkungan</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Password Baru</th>
              <th className="px-4 py-2 font-medium">Kirim</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {results.map((r, i) => (
              <tr
                key={r.id || i}
                className={
                  r.ok
                    ? 'bg-white hover:bg-green-50/40 transition-colors'
                    : r.skipped
                    ? 'bg-yellow-50/40'
                    : 'bg-red-50/40'
                }
              >
                {/* Nama */}
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <p className="font-medium text-gray-800">{r.nama || r.nickname}</p>
                  <p className="text-xs text-gray-400">{r.nickname}</p>
                </td>

                {/* Lingkungan */}
                <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">
                  {r.lingkungan || <span className="text-gray-300 italic">—</span>}
                </td>

                {/* Status badge */}
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <ResultBadge result={r} />
                  {!r.ok && r.error && (
                    <p className="text-xs text-red-500 mt-0.5 max-w-[160px] truncate" title={r.error}>
                      {r.error}
                    </p>
                  )}
                </td>

                {/* Password */}
                <td className="px-4 py-2.5">
                  {r.ok && r.password ? (
                    <div className="flex items-center gap-1.5">
                      <code className="font-mono text-sm bg-gray-100 px-2 py-0.5 rounded select-all">
                        {r.password}
                      </code>
                      <button
                        onClick={() => {
                          navigator.clipboard.writeText(r.password);
                          toast.success('Password disalin!');
                        }}
                        className="text-gray-400 hover:text-gray-700 transition-colors"
                        title="Salin password"
                      >
                        <ClipboardCopy size={13} />
                      </button>
                    </div>
                  ) : (
                    <span className="text-gray-300 text-xs italic">—</span>
                  )}
                </td>

                {/* Tombol WA */}
                <td className="px-4 py-2.5">
                  {r.ok && r.password && (r.hp_ortu || r.hp_anak) ? (
                    <button
                      onClick={() => openWA(r, r.password)}
                      className="inline-flex items-center gap-1.5 text-xs bg-green-500 hover:bg-green-600 text-white px-2.5 py-1 rounded-lg transition-colors"
                    >
                      <MessageCircle size={12} /> WA
                    </button>
                  ) : (
                    <span className="text-gray-300 text-xs italic">
                      {r.ok ? 'No HP kosong' : '—'}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Komponen Utama: AdminPage ─────────────────────────────────────────────────
export default function AdminPage() {
  const { user: currentUser } = useAuth();

  // State yang sudah ada (tidak diubah)
  const [users, setUsers]             = useState<any[]>([]);
  const [configs, setConfigs]         = useState<Record<string, string>>({});
  const [saving, setSaving]           = useState(false);

  // State untuk Mass Reset
  const [massLoading, setMassLoading]   = useState(false);
  const [massResults, setMassResults]   = useState<any[]>([]);
  const [massProgress, setMassProgress] = useState<{ status: string; total?: number; success?: number; skipped?: number; failed?: number; error?: string; hint?: string } | null>(null);

  // GitHub-style confirmation modal for mass reset
  const [showMassResetConfirm, setShowMassResetConfirm] = useState(false);
  const [massResetInput,       setMassResetInput]       = useState('');

  // Per-user reset password
  const [resettingUserId,  setResettingUserId]  = useState<string | null>(null);
  const [singleResetResult, setSingleResetResult] = useState<{ userId: string; password: string } | null>(null);

  // Delete account
  const [deletingUserId,   setDeletingUserId]   = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<{ user: any } | null>(null);
  const [deleteInput,       setDeleteInput]      = useState('');

  // User search (Kelola Akun section)
  const [userSearch,       setUserSearch]       = useState('');

  // State untuk Reset Daftar Ulang
  const [reregYear,      setReregYear]      = useState<string>('');
  const [reregStats,     setReregStats]     = useState<{ done: number; total: number } | null>(null);
  const [reregResetting, setReregResetting] = useState(false);
  const [reregList,      setReregList]      = useState<any[]>([]);
  const [reregListLoading, setReregListLoading] = useState(false);
  const [cancellingId,   setCancellingId]   = useState<string | null>(null);
  const [editNdu,        setEditNdu]        = useState<{ reregId: string; userId: string; value: string } | null>(null);
  const [savingNdu,      setSavingNdu]      = useState(false);

  // Pending Reregistration Copy & Remind
  const [pendingReregUsers, setPendingReregUsers] = useState<any[]>([]);
  const [showPendingModal, setShowPendingModal]   = useState(false);
  const [pendingSearch,     setPendingSearch]     = useState('');

  function copyPendingReregText(mode: 'names' | 'wa') {
    if (!pendingReregUsers.length) {
      toast.error('Tidak ada pendaftar yang belum daftar ulang');
      return;
    }
    const filtered = pendingReregUsers.filter(u =>
      !pendingSearch ||
      (u.nama_panggilan || u.nickname || '').toLowerCase().includes(pendingSearch.toLowerCase()) ||
      (u.lingkungan || '').toLowerCase().includes(pendingSearch.toLowerCase())
    );

    if (mode === 'names') {
      const text = filtered.map((u, i) => `${i + 1}. ${u.nama_panggilan || u.nickname} (${u.lingkungan || '-'})`).join('\n');
      navigator.clipboard.writeText(text);
      toast.success('Daftar nama berhasil disalin!');
    } else {
      const text = `⚠️ PENGUMUMAN DAFTAR ULANG MISDINAR PERIODE ${reregYear}\n\n` +
        `Dimohon kepada teman-teman berikut yang belum melakukan daftar ulang untuk segera mengisi form daftar ulang di aplikasi SIGMA:\n\n` +
        filtered.map((u, i) => `${i + 1}. ${u.nama_panggilan || u.nickname} (${u.lingkungan || '-'})`).join('\n') +
        `\n\nTerima kasih! Berkah Dalem 🙏`;
      navigator.clipboard.writeText(text);
      toast.success('Format WA berhasil disalin!');
    }
  }

  function exportPendingReregExcel() {
    if (!pendingReregUsers.length) {
      toast.error('Tidak ada pendaftar yang belum daftar ulang');
      return;
    }
    const filtered = pendingReregUsers.filter(u =>
      !pendingSearch ||
      (u.nama_panggilan || u.nama_lengkap || u.nickname || '').toLowerCase().includes(pendingSearch.toLowerCase()) ||
      (u.lingkungan || '').toLowerCase().includes(pendingSearch.toLowerCase())
    );

    if (!filtered.length) {
      toast.error('Tidak ada data yang cocok dengan pencarian');
      return;
    }

    const rows = filtered.map((m, i) => ({
      'No': i + 1,
      'Nama Panggilan': m.nama_panggilan || '',
      'Nama Lengkap': m.nama_lengkap || '',
      'Nickname': m.nickname || '',
      'Lingkungan': m.lingkungan || '',
      'Wilayah': m.wilayah || '',
      'Pendidikan': m.pendidikan || '',
      'Sekolah': m.sekolah || '',
      'HP Anak': m.hp_anak || '',
      'HP Ortu': m.hp_ortu || '',
      'Status': m.status || 'Active',
    }));

    const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const headers = Object.keys(rows[0]);
    let html = `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>
<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:11px;">
<thead><tr style="background:#8B0000;color:#ffffff;">${headers.map(h => `<th style="font-weight:bold;padding:6px;">${esc(h)}</th>`).join('')}</tr></thead>
<tbody>${rows.map(row => `<tr>${headers.map(h => `<td>${esc((row as any)[h])}</td>`).join('')}</tr>`).join('')}</tbody>
</table></body></html>`;

    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `belum_daftar_ulang_${reregYear || new Date().getFullYear()}.xls`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Excel ${filtered.length} anggota belum daftar ulang berhasil diunduh!`);
  }

  // State untuk Auto-Retire
  const [autoRetiring,   setAutoRetiring]   = useState(false);
  const [retireResult,   setRetireResult]   = useState<number | null>(null);

  // State untuk Recalculate Rekap
  const [recalcRunning,  setRecalcRunning]  = useState(false);
  const [recalcResult,   setRecalcResult]   = useState<{ processed: number } | null>(null);

  // State untuk Reset Tugas Data
  const [resetTugasRunning, setResetTugasRunning] = useState(false);
  const [showResetTugasConfirm, setShowResetTugasConfirm] = useState(false);
  const [resetTugasInput, setResetTugasInput] = useState('');

  // ── Fungsi: Load users (tidak berubah) ──────────────────────────────────
  const loadUsers = useCallback(async () => {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .order('nama_panggilan');
    if (error) console.error('[loadUsers]', error.message);
    setUsers(data ?? []);
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  // ────────────────────────────────────────────────────────────────────────────
  // MASS RESET — via Edge Function admin-reset-password (sudah deployed)
  async function massResetAllPasswords() {
    const targetCount = users.filter(
      (u) => ['Active', 'Pending'].includes(u.status) && u.role !== 'Administrator'
    ).length;

    if (targetCount === 0) {
      toast('Tidak ada anggota aktif/pending yang perlu direset.', { icon: 'ℹ️' });
      return;
    }

    // Confirmation handled by modal — this function is called after user types phrase
    setShowMassResetConfirm(false);
    setMassResetInput('');
    setMassLoading(true);
    setMassResults([]);
    setMassProgress({ status: 'running', total: targetCount });

    try {
      // Force-refresh session agar token tidak expired
      const { data: refreshed } = await supabase.auth.refreshSession();
      const token = refreshed?.session?.access_token;
      if (!token) {
        setMassProgress({ status: 'error', error: 'Sesi login tidak ditemukan atau expired. Silakan login ulang.' });
        toast.error('Sesi tidak ditemukan, login ulang.');
        return;
      }

      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
      const res = await fetch(`${supabaseUrl}/functions/v1/admin-reset-password`, {
        method:  'POST',
        headers: {
          'Content-Type':  'application/json',
          'Authorization': `Bearer ${token}`,
          'apikey':        import.meta.env.VITE_SUPABASE_ANON_KEY as string,
        },
        body: JSON.stringify({ mode: 'provision_all' }),
      });

      if (!res.ok) {
        const txt = await res.text();
        const msg = `HTTP ${res.status}: ${txt.slice(0, 200)}`;
        setMassProgress({ status: 'error', error: msg });
        toast.error('Mass reset gagal: ' + msg);
        return;
      }

      const data = await res.json();

      if (!data?.ok) {
        const msg = data?.message || data?.error || 'Respons tidak valid dari server.';
        setMassProgress({ status: 'error', error: msg });
        toast.error('Mass reset ditolak: ' + msg);
        return;
      }

      const { total, success, skipped, failed, results } = data;
      setMassResults(results ?? []);
      setMassProgress({ status: 'done', total: total ?? 0, success: success ?? 0, skipped: skipped ?? 0, failed: failed ?? 0 });

      if (failed === 0) {
        toast.success(`✅ ${success} password berhasil direset!`, { duration: 5000 });
      } else {
        toast(`⚠️ Selesai: ${success} sukses, ${skipped} dilewati, ${failed} gagal.`,
          { duration: 8000, icon: '⚠️' });
      }

    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err);
      setMassProgress({ status: 'error', error: msg });
      toast.error('Terjadi kesalahan: ' + msg);
    } finally {
      setMassLoading(false);
    }
  }

  // ── Per-user reset password ───────────────────────────────────────────────
  async function resetSinglePassword(userId: string) {
    setResettingUserId(userId);
    setSingleResetResult(null);
    try {
      const { data: refreshed } = await supabase.auth.refreshSession();
      const token = refreshed?.session?.access_token;
      if (!token) { toast.error('Sesi expired, login ulang'); return; }
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
      const res = await fetch(`${supabaseUrl}/functions/v1/admin-reset-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ user_ids: [userId] }),
      });
      const json = await res.json();
      if (!res.ok) { toast.error(json?.error || 'Gagal reset'); return; }
      const result = json?.results?.[0] || json;
      if (result?.password) {
        setSingleResetResult({ userId, password: result.password });
        toast.success('Password berhasil direset');
      } else {
        toast.error('Reset berhasil tapi password tidak tersedia');
      }
    } catch (err: any) {
      toast.error('Error: ' + err.message);
    } finally {
      setResettingUserId(null);
    }
  }

  // ── Delete account ────────────────────────────────────────────────────────
  async function deleteUserAccount(userId: string) {
    setDeletingUserId(userId);
    setShowDeleteConfirm(null);
    setDeleteInput('');
    try {
      const { data: refreshed } = await supabase.auth.refreshSession();
      const token = refreshed?.session?.access_token;
      if (!token) { toast.error('Sesi expired, login ulang'); return; }
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
      // Try edge function first; fallback to direct delete from users table
      const res = await fetch(`${supabaseUrl}/functions/v1/admin-delete-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ user_id: userId }),
      });
      if (res.ok) {
        toast.success('Akun berhasil dihapus');
        setUsers(prev => prev.filter(u => u.id !== userId));
        return;
      }
      // Fallback: soft delete (set status = Deleted)
      const { error } = await supabase.from('users').update({ status: 'Deleted' }).eq('id', userId);
      if (error) { toast.error('Gagal hapus: ' + error.message); return; }
      toast.success('Akun di-nonaktifkan (status Deleted)');
      setUsers(prev => prev.filter(u => u.id !== userId));
    } catch (err: any) {
      toast.error('Error: ' + err.message);
    } finally {
      setDeletingUserId(null);
    }
  }

  // ── Load + Save configs ───────────────────────────────────────────────────
  const loadConfigs = useCallback(async () => {
    const allKeys = Object.values(CONFIG_GROUPS).flat();
    const { data } = await supabase
      .from('system_config')
      .select('key, value')
      .in('key', allKeys);
    if (data) {
      const map: Record<string, string> = {};
      data.forEach((r: any) => { map[r.key] = r.value; });
      setConfigs(map);
    }
  }, []);

  useEffect(() => { loadConfigs(); }, [loadConfigs]);

  async function saveConfig(key: string, value: string) {
    if (key.endsWith('_date') && value) {
      const d = new Date(value);
      if (isNaN(d.getTime())) { toast.error(`Nilai tanggal tidak valid: "${value}"`); return; }
    }
    setSaving(true);
    const { error } = await supabase
      .from('system_config')
      .upsert({ key, value, updated_by: currentUser?.id, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    setSaving(false);
    if (error) toast.error('Gagal simpan: ' + error.message);
    else toast.success(`${key} disimpan`);
  }

  // ── Rereg stats + reset ───────────────────────────────────────────────────
  async function loadReregStats(year: string) {
    if (!year) return;
    const yr = parseInt(year);
    const [{ count: done }, { count: total }] = await Promise.all([
      supabase.from('reregistrations').select('id', { count: 'exact', head: true }).eq('tahun', yr),
      supabase.from('users').select('id', { count: 'exact', head: true })
        .in('status', ['Active', 'Pending']).neq('role', 'Administrator')
        .or(`registration_year.is.null,registration_year.neq.${yr}`),
    ]);
    setReregStats({ done: done || 0, total: total || 0 });
    loadReregList(year);
  }

  async function loadReregList(year: string) {
    if (!year) return;
    setReregListLoading(true);
    const { data, error } = await supabase
      .from('reregistrations')
      .select('id, tahun, user_id, submitted_at, users!user_id(nama_panggilan, nickname, lingkungan, pendidikan, nomor_data_umat)')
      .eq('tahun', parseInt(year))
      .order('submitted_at', { ascending: false });
    if (error) console.error('[loadReregList]', error.message);
    setReregList(data || []);
    setReregListLoading(false);
  }

  async function cancelRereg(id: string, nama: string) {
    if (!window.confirm(`Batalkan daftar ulang milik ${nama}?\nMereka bisa daftar ulang lagi setelahnya.`)) return;
    setCancellingId(id);
    const { error } = await supabase.from('reregistrations').delete().eq('id', id);
    setCancellingId(null);
    if (error) { toast.error('Gagal batalkan: ' + error.message); return; }
    toast.success(`Daftar ulang ${nama} dibatalkan`);
    setReregList(prev => prev.filter(r => r.id !== id));
    setReregStats(prev => prev ? { ...prev, done: prev.done - 1 } : null);
  }

  async function saveNdu() {
    if (!editNdu) return;
    setSavingNdu(true);
    const val = editNdu.value.trim() || null;
    const { error } = await supabase.from('users').update({ nomor_data_umat: val }).eq('id', editNdu.userId);
    setSavingNdu(false);
    if (error) { toast.error('Gagal simpan: ' + error.message); return; }
    setReregList(prev => prev.map(r =>
      r.id === editNdu.reregId ? { ...r, users: { ...r.users, nomor_data_umat: val } } : r
    ));
    setEditNdu(null);
    toast.success('Nomor Data Umat disimpan');
  }

  async function resetReregistrations() {
    if (!reregYear) { toast.error('Pilih tahun terlebih dahulu'); return; }
    const confirmed = window.confirm(
      `⚠️ KONFIRMASI RESET DAFTAR ULANG\n\nSemua data daftar ulang tahun ${reregYear} akan dihapus.\nAnggota yang sudah daftar ulang akan dianggap belum daftar ulang.\n\nLanjutkan?`
    );
    if (!confirmed) return;
    setReregResetting(true);
    const { error } = await supabase.from('reregistrations').delete().eq('tahun', parseInt(reregYear));
    setReregResetting(false);
    if (error) { toast.error('Gagal reset: ' + error.message); return; }
    toast.success(`Data daftar ulang ${reregYear} berhasil direset`);
    loadReregStats(reregYear);
  }

  async function recalculateRekap() {
    if (!confirm('Hitung ulang rekap per acara dari penugasan dan presensi yang terhubung? Scan lama tanpa acara perlu diperiksa terpisah.')) return;
    setRecalcRunning(true);
    setRecalcResult(null);
    const { data, error } = await supabase.rpc('admin_recalc_rekap');
    setRecalcRunning(false);
    if (error) { toast.error('Gagal: ' + error.message); return; }
    if (!data?.ok) { toast.error(data?.error || 'Gagal'); return; }
    const processed = Number(data?.processed ?? 0);
    setRecalcResult({ processed });
    toast.success(`Rekap dihitung ulang — ${processed} hasil acara diproses`);
    if (Number(data?.unlinked_scans) > 0) toast(`${data.unlinked_scans} scan belum memiliki acara atau sesi yang pasti dan perlu diperiksa.`);
  }

  async function exportUserData() {
    const { data, error } = await supabase
      .from('users')
      .select('nickname, nama_panggilan, nama_lengkap, role, status, lingkungan, wilayah, pendidikan, sekolah, tanggal_lahir, hp_anak, hp_ortu, email, nomor_data_umat, created_at')
      .order('nama_panggilan');
    if (error) { toast.error('Gagal export: ' + error.message); return; }
    if (!data?.length) { toast('Tidak ada data'); return; }

    const cols = [
      'No', 'Nama Panggilan', 'Nama Lengkap', 'Nickname', 'Role', 'Status',
      'Lingkungan', 'Wilayah', 'Pendidikan', 'Sekolah', 'Tgl Lahir',
      'HP Anak', 'HP Ortu', 'Email', 'No. Data Umat', 'Tgl Daftar',
    ];
    const esc = (v: any) => String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const rows = data.map((u: any, i: number) => [
      i + 1, u.nama_panggilan, u.nama_lengkap, u.nickname, u.role, u.status,
      u.lingkungan, u.wilayah, u.pendidikan, u.sekolah, u.tanggal_lahir,
      u.hp_anak, u.hp_ortu, u.email, u.nomor_data_umat,
      u.created_at ? new Date(u.created_at).toLocaleDateString('id-ID') : '',
    ]);

    const tHead = `<tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr>`;
    const tBody = rows.map((r: any[]) => `<tr>${r.map((v: any) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('');
    const html = `<html><head><meta charset="utf-8"/></head><body><table border="1">${tHead}${tBody}</table></body></html>`;
    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = `data-anggota-sigma-${new Date().toISOString().slice(0,10)}.xls`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`${data.length} anggota diekspor`);
  }

  async function resetTugasData() {
    setResetTugasRunning(true);
    setShowResetTugasConfirm(false);
    setResetTugasInput('');
    const { error } = await supabase.rpc('admin_reset_tugas_data');
    setResetTugasRunning(false);
    if (error) { toast.error('Gagal reset: ' + error.message); return; }
    toast.success('Data tugas, scan, dan poin berhasil direset. Data personal tetap utuh.');
  }

  async function autoRetireNonRereg() {
    const confirmed = window.confirm(
      '⚠️ AUTO-RETIRE\n\nMisdinar Aktif yang belum daftar ulang setelah close date akan di-set Retired.\n\nPastikan rereg_close_date sudah lewat. Lanjutkan?'
    );
    if (!confirmed) return;
    setAutoRetiring(true);
    setRetireResult(null);
    const { data, error } = await supabase.rpc('auto_retire_non_rereg');
    setAutoRetiring(false);
    if (error) { toast.error('Gagal: ' + error.message); return; }
    const count = typeof data === 'number' ? data : 0;
    setRetireResult(count);
    if (count === 0) toast('Tidak ada anggota yang perlu di-retire (close date belum lewat atau semua sudah rereg).');
    else toast.success(`${count} anggota berhasil di-retire.`);
    if (reregYear) loadReregStats(reregYear);
  }

  // ── Pagination ────────────────────────────────────────────────────────────
  const pgRereg = usePagination(reregList, 10);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-8">
      {/* ── Header ── */}
      <div className="flex items-center gap-3">
        <Settings className="text-indigo-600 dark:text-indigo-400" size={28} />
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Admin Panel</h1>
          <p className="text-sm text-gray-500 dark:text-slate-400">Kelola konfigurasi dan akun anggota</p>
        </div>
      </div>

      {/* ── Section: Mass Reset Password ── */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm overflow-hidden">
        {/* Section header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-slate-800 bg-gradient-to-r from-red-50 to-orange-50 dark:from-slate-800 dark:to-slate-800/80">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-red-100 dark:bg-red-950/60 rounded-lg border border-red-200 dark:border-red-800/50">
              <KeyRound className="text-red-600 dark:text-red-400" size={20} />
            </div>
            <div>
              <h2 className="font-semibold text-gray-900 dark:text-white">Mass Reset Password</h2>
              <p className="text-xs text-gray-500 dark:text-slate-400">
                Generate ulang password semua anggota Active &amp; Pending
              </p>
            </div>
          </div>

          <button
            onClick={() => { setMassResetInput(''); setShowMassResetConfirm(true); }}
            disabled={massLoading}
            className={[
              'flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-all',
              massLoading
                ? 'bg-gray-100 dark:bg-slate-800 text-gray-400 dark:text-slate-500 cursor-not-allowed'
                : 'bg-red-600 hover:bg-red-700 active:scale-95 text-white shadow-sm',
            ].join(' ')}
          >
            {massLoading ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Memproses…
              </>
            ) : (
              <>
                <RefreshCw size={16} />
                Reset Semua
              </>
            )}
          </button>
        </div>

        {/* Progress / Status banner */}
        <div className="px-6 py-4">
          {/* Belum pernah dijalankan */}
          {!massProgress && !massLoading && (
            <p className="text-sm text-gray-400 dark:text-slate-400 italic text-center py-4">
              Klik "Reset Semua" untuk memulai. Password baru akan tampil di tabel di bawah.
            </p>
          )}

          {/* Sedang berjalan */}
          {massLoading && (
            <div className="flex items-center gap-3 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 rounded-xl px-4 py-3 border border-blue-200 dark:border-blue-800/50">
              <Loader2 size={18} className="animate-spin shrink-0" />
              <div>
                <p className="font-medium text-sm">Sedang memproses…</p>
                <p className="text-xs text-blue-500 dark:text-blue-400">
                  Proses ini bisa memakan waktu 30–120 detik tergantung jumlah anggota.
                  Jangan tutup halaman ini.
                </p>
              </div>
            </div>
          )}

          {/* Selesai — sukses penuh */}
          {massProgress?.status === 'done' && massProgress.failed === 0 && (
            <div className="flex items-start gap-3 bg-green-50 dark:bg-emerald-950/40 text-green-800 dark:text-emerald-300 border border-green-200 dark:border-emerald-800/60 rounded-xl px-4 py-3">
              <CheckCircle2 size={18} className="shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-sm">
                  ✅ {massProgress.success} password berhasil direset!
                </p>
                {(massProgress.skipped ?? 0) > 0 && (
                  <p className="text-xs text-green-600 dark:text-emerald-400">
                    {massProgress.skipped} user dilewati (email kosong).
                  </p>
                )}
                <p className="text-xs text-green-600 dark:text-emerald-400 mt-1">
                  Kirim password baru ke masing-masing anggota via WhatsApp di tabel di bawah.
                </p>
              </div>
            </div>
          )}

          {/* Selesai — ada kegagalan sebagian */}
          {massProgress?.status === 'done' && (massProgress.failed ?? 0) > 0 && (
            <div className="flex items-start gap-3 bg-yellow-50 dark:bg-amber-950/40 text-yellow-800 dark:text-amber-300 border border-yellow-200 dark:border-amber-800/60 rounded-xl px-4 py-3">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-sm">
                  Selesai dengan peringatan — {massProgress.failed} user gagal direset
                </p>
                <p className="text-xs text-yellow-600 dark:text-amber-400">
                  Sukses: {massProgress.success} | Dilewati: {massProgress.skipped} | Gagal: {massProgress.failed}
                </p>
                <p className="text-xs text-yellow-600 dark:text-amber-400 mt-1">
                  Cek kolom "Gagal" di tabel untuk detail error per-user.
                </p>
              </div>
            </div>
          )}

          {/* Error total */}
          {massProgress?.status === 'error' && (
            <div className="flex items-start gap-3 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800/60 rounded-xl px-4 py-3">
              <XCircle size={18} className="shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-sm">Mass reset gagal</p>
                <p className="text-xs text-red-600 dark:text-red-400 mt-0.5 font-mono">
                  {massProgress.error}
                </p>
                {massProgress.hint && (
                  <p className="text-xs text-red-500 dark:text-red-400 mt-1 bg-red-100 dark:bg-red-950/60 px-2 py-1 rounded">
                    💡 {massProgress.hint}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Tabel hasil */}
          <MassResetResultsTable results={massResults} />
        </div>
      </section>

      {/* ── Section: Reset Daftar Ulang ── */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="flex items-center gap-3 px-6 py-4 border-b border-gray-100 dark:border-slate-800 bg-gradient-to-r from-purple-50 to-fuchsia-50 dark:from-slate-800 dark:to-slate-800/80">
          <div className="p-2 bg-purple-100 dark:bg-purple-950/60 rounded-lg border border-purple-200 dark:border-purple-800/50">
            <RotateCcw className="text-purple-600 dark:text-purple-400" size={20} />
          </div>
          <div>
            <h2 className="font-semibold text-gray-900 dark:text-white">Reset Daftar Ulang</h2>
            <p className="text-xs text-gray-500 dark:text-slate-400">Hapus status daftar ulang anggota untuk tahun tertentu</p>
          </div>
        </div>
        <div className="px-6 py-5 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 dark:text-slate-300 mb-1">Tahun</label>
              <input
                type="number"
                className="input w-32 text-sm font-mono"
                placeholder={new Date().getFullYear().toString()}
                value={reregYear}
                onChange={e => { setReregYear(e.target.value); setReregStats(null); }}
                min="2020" max="2100"
              />
            </div>
            <button
              onClick={() => loadReregStats(reregYear)}
              disabled={!reregYear}
              className="px-4 py-2 bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-700 dark:text-slate-200 rounded-lg text-sm font-medium transition-colors disabled:opacity-40"
            >
              Cek Status
            </button>
            {reregStats && (
              <button
                onClick={resetReregistrations}
                disabled={reregResetting || reregStats.done === 0}
                className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              >
                {reregResetting
                  ? <><Loader2 size={14} className="animate-spin" /> Mereset...</>
                  : <><RotateCcw size={14} /> Reset {reregYear}</>
                }
              </button>
            )}
          </div>

          {reregStats && (
            <div className="flex flex-wrap gap-4 text-sm">
              <div className="bg-green-50 dark:bg-emerald-950/40 border border-green-200 dark:border-emerald-800/60 rounded-xl px-4 py-3 text-center min-w-[100px]">
                <p className="text-2xl font-black text-green-700 dark:text-emerald-300">{reregStats.done}</p>
                <p className="text-xs text-green-600 dark:text-emerald-400">Sudah Daftar Ulang</p>
              </div>
              <div className="bg-orange-50 dark:bg-orange-950/40 border border-orange-200 dark:border-orange-800/60 rounded-xl px-4 py-3 flex-1 min-w-[240px] flex items-center justify-between gap-3">
                <div>
                  <p className="text-2xl font-black text-orange-600 dark:text-orange-300">{reregStats.total - reregStats.done}</p>
                  <p className="text-xs text-orange-500 dark:text-orange-400 font-medium">Belum Daftar Ulang</p>
                </div>
                {reregStats.total - reregStats.done > 0 && (
                  <div className="flex gap-1.5 flex-wrap">
                    <button
                      onClick={() => copyPendingReregText('wa')}
                      className="px-3 py-1.5 bg-orange-600 hover:bg-orange-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1 shadow-sm transition-all"
                      title="Copy pengumuman format WA"
                    >
                      <ClipboardCopy size={13} /> Copy WA
                    </button>
                    <button
                      onClick={exportPendingReregExcel}
                      className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-semibold flex items-center gap-1 shadow-sm transition-all"
                      title="Export data anggota belum daftar ulang ke Excel"
                    >
                      <FileSpreadsheet size={13} /> Export Excel
                    </button>
                    <button
                      onClick={() => setShowPendingModal(true)}
                      className="px-3 py-1.5 bg-orange-100 dark:bg-orange-900/60 text-orange-800 dark:text-orange-200 hover:bg-orange-200 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all"
                    >
                      <Eye size={13} /> Detail
                    </button>
                  </div>
                )}
              </div>
              <div className="bg-gray-50 dark:bg-slate-800/90 border border-gray-200 dark:border-slate-700 rounded-xl px-4 py-3 text-center min-w-[100px]">
                <p className="text-2xl font-black text-gray-700 dark:text-slate-100">{reregStats.total}</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">Total Anggota Aktif</p>
              </div>
            </div>
          )}

          {/* List yang sudah daftar ulang */}
          {reregStats && reregStats.done > 0 && (
            <div className="border border-gray-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 bg-gray-50 dark:bg-slate-800/90 border-b border-gray-200 dark:border-slate-800">
                <span className="text-sm font-semibold text-gray-700 dark:text-slate-200">
                  Sudah Daftar Ulang ({reregStats.done})
                </span>
                {reregListLoading && <span className="text-xs text-gray-400 dark:text-slate-400">Memuat...</span>}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 dark:bg-slate-800 text-xs text-gray-500 dark:text-slate-300">
                    <tr>
                      <th className="px-4 py-2 text-left font-medium">#</th>
                      <th className="px-4 py-2 text-left font-medium">Nama</th>
                      <th className="px-4 py-2 text-left font-medium">Lingkungan</th>
                      <th className="px-4 py-2 text-left font-medium">No. Data Umat</th>
                      <th className="px-4 py-2 text-left font-medium">Tgl Submit</th>
                      <th className="px-4 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                    {pgRereg.paged.map((r: any, i: number) => (
                      <tr key={r.id} className="hover:bg-gray-50 dark:hover:bg-slate-800/50">
                        <td className="px-4 py-2.5 text-xs text-gray-400 dark:text-slate-400">
                          {(pgRereg.page - 1) * pgRereg.pageSize + i + 1}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-medium text-gray-900 dark:text-slate-100">{r.users?.nama_panggilan || '—'}</span>
                          <span className="text-gray-400 dark:text-slate-400 text-xs ml-1.5">@{r.users?.nickname}</span>
                        </td>
                        <td className="px-4 py-2.5 text-gray-500 dark:text-slate-300 text-xs">{r.users?.lingkungan || '—'}</td>
                        <td className="px-4 py-2.5 text-xs">
                          {editNdu?.reregId === r.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                className="input text-xs font-mono px-2 py-1 h-7 w-24"
                                value={editNdu!.value}
                                maxLength={20}
                                placeholder="Contoh: 1111"
                                autoFocus
                                onChange={e => setEditNdu(n => n ? { ...n, value: e.target.value } : null)}
                                onKeyDown={e => { if (e.key === 'Enter') saveNdu(); if (e.key === 'Escape') setEditNdu(null); }}
                              />
                              <button onClick={saveNdu} disabled={savingNdu} className="p-1 text-green-600 dark:text-green-400 hover:text-green-800 disabled:opacity-40">
                                {savingNdu ? <Loader2 size={13} className="animate-spin"/> : <Check size={13}/>}
                              </button>
                              <button onClick={() => setEditNdu(null)} className="p-1 text-gray-400 hover:text-gray-600">
                                <X size={13}/>
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 group">
                              {r.users?.nomor_data_umat
                                ? <span className="font-mono font-medium text-brand-800 dark:text-amber-400">{r.users.nomor_data_umat}</span>
                                : <span className="text-gray-300 dark:text-slate-500">—</span>
                              }
                              <button
                                onClick={() => setEditNdu({ reregId: r.id, userId: r.user_id, value: r.users?.nomor_data_umat || '' })}
                                className="opacity-0 group-hover:opacity-100 p-0.5 text-gray-400 hover:text-brand-800 transition-opacity"
                                title="Edit Nomor Data Umat"
                              >
                                <Edit2 size={11}/>
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-gray-500 dark:text-slate-300 text-xs">
                          {r.submitted_at ? new Date(r.submitted_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            onClick={() => cancelRereg(r.id, r.users?.nama_panggilan || r.users?.nickname)}
                            disabled={cancellingId === r.id}
                            className="text-xs text-red-500 hover:text-red-700 hover:underline disabled:opacity-40 transition-colors"
                          >
                            {cancellingId === r.id ? 'Membatalkan...' : 'Batalkan'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {reregList.length > 0 && (
                <div className="px-4">
                  <Pagination {...pgRereg} onPage={pgRereg.goTo} label="pendaftar" />
                </div>
              )}
            </div>
          )}

          {/* Auto-retire */}
          <div className="border-t border-gray-100 dark:border-slate-800 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-gray-800 dark:text-slate-100">Auto-Retire Non-Rereg</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  Misdinar Aktif yang belum daftar ulang setelah <code>rereg_close_date</code> otomatis di-set Retired.
                  Hanya jalan jika close date sudah lewat.
                </p>
                {configs['rereg_close_date'] ? (
                  <p className={`text-xs mt-1 font-medium ${
                    new Date(configs['rereg_close_date']) < new Date()
                      ? 'text-orange-600 dark:text-orange-400'
                      : 'text-blue-600 dark:text-blue-400'
                  }`}>
                    Close date: {configs['rereg_close_date']}
                    {new Date(configs['rereg_close_date']) < new Date()
                      ? ' — sudah lewat, Auto-Retire akan berjalan'
                      : ' — belum lewat, Auto-Retire tidak akan jalan'}
                  </p>
                ) : (
                  <p className="text-xs mt-1 text-red-500 dark:text-red-400">rereg_close_date belum diset di Konfigurasi Sistem</p>
                )}
              </div>
              <button
                onClick={autoRetireNonRereg}
                disabled={autoRetiring}
                className="inline-flex items-center gap-2 px-4 py-2 bg-gray-800 dark:bg-slate-700 hover:bg-gray-900 dark:hover:bg-slate-600 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              >
                {autoRetiring
                  ? <><Loader2 size={14} className="animate-spin" /> Memproses...</>
                  : '⚡ Jalankan Auto-Retire'
                }
              </button>
            </div>
            {retireResult !== null && (
              <div className={`mt-3 rounded-xl px-4 py-3 text-sm font-medium ${retireResult > 0 ? 'bg-orange-50 dark:bg-orange-950/40 text-orange-700 dark:text-orange-300' : 'bg-green-50 dark:bg-emerald-950/40 text-green-700 dark:text-emerald-300'}`}>
                {retireResult > 0
                  ? `✓ ${retireResult} anggota berhasil di-retire.`
                  : '✓ Tidak ada yang perlu di-retire (close date belum lewat atau semua sudah rereg).'}
              </div>
            )}
          </div>

          {/* Recalculate Rekap */}
          <div className="border-t border-gray-100 dark:border-slate-800 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-gray-800 dark:text-slate-100">Hitung Ulang Rekap Poin</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  Recalculate semua rekap poin dari data scan. Jalankan jika Papan Poin kosong atau datanya terlihat salah.
                </p>
              </div>
              <button
                onClick={recalculateRekap}
                disabled={recalcRunning}
                className="inline-flex items-center gap-2 px-4 py-2 bg-brand-800 hover:bg-brand-900 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              >
                {recalcRunning
                  ? <><Loader2 size={14} className="animate-spin" /> Menghitung...</>
                  : '📊 Hitung Ulang Rekap'
                }
              </button>
            </div>
            {recalcResult && (
              <div className="mt-3 rounded-xl px-4 py-3 text-sm font-medium bg-green-50 dark:bg-emerald-950/40 text-green-700 dark:text-emerald-300 border border-green-200 dark:border-emerald-800/60">
                ✓ {recalcResult.processed} minggu berhasil dihitung ulang.
              </div>
            )}
          </div>

          {/* Export Data Anggota */}
          <div className="border-t border-gray-100 dark:border-slate-800 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-gray-800 dark:text-slate-100">Export Data Anggota</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  Unduh semua data anggota (nama, kontak, lingkungan, role, status, dll) sebagai file Excel.
                </p>
              </div>
              <button
                onClick={exportUserData}
                className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-sm font-medium transition-colors"
              >
                <Download size={14} /> Export Excel
              </button>
            </div>
          </div>

          {/* Reset Data Tugas */}
          <div className="border-t border-gray-100 dark:border-slate-800 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-gray-800 dark:text-slate-100">Reset Data Tugas</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  Hapus semua data scan, tugas (assignments), jadwal yang sudah digenerate, poin, dan riwayat tukar jadwal.
                  <span className="text-red-500 dark:text-red-400 font-medium"> Data personal anggota tidak terhapus.</span>
                </p>
              </div>
              <button
                onClick={() => { setShowResetTugasConfirm(true); setResetTugasInput(''); }}
                disabled={resetTugasRunning}
                className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
              >
                {resetTugasRunning
                  ? <><Loader2 size={14} className="animate-spin" /> Mereset...</>
                  : <><RotateCcw size={14} /> Reset Data Tugas</>
                }
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Modal konfirmasi reset tugas */}
      {showResetTugasConfirm && (
        <div className="modal-overlay">
          <div className="modal-card w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-red-100 dark:bg-red-950/60 rounded-lg shrink-0 border border-red-200 dark:border-red-800/50"><AlertTriangle className="text-red-600 dark:text-red-400" size={20}/></div>
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">Reset Data Tugas</h3>
                <p className="text-sm text-gray-600 dark:text-slate-300 mt-1">
                  Tindakan ini akan menghapus <strong>permanen</strong>:
                </p>
                <ul className="text-sm text-gray-600 dark:text-slate-300 mt-2 list-disc pl-4 space-y-0.5">
                  <li>Semua record scan</li>
                  <li>Semua assignments (tugas yang sudah digenerate)</li>
                  <li>Semua rekap &amp; poin</li>
                  <li>Riwayat tukar jadwal</li>
                  <li>Absensi latihan</li>
                </ul>
                <p className="text-sm text-gray-600 dark:text-slate-300 mt-2">Data events (kalender liturgi) dan data personal anggota <strong>tidak</strong> terhapus.</p>
              </div>
            </div>
            <div>
              <label className="text-xs font-medium text-gray-700 dark:text-slate-300">
                Ketik <code className="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono font-bold text-red-700 dark:text-red-400">RESET TUGAS</code> untuk konfirmasi:
              </label>
              <input
                className="input mt-1 w-full font-mono"
                value={resetTugasInput}
                onChange={e => setResetTugasInput(e.target.value)}
                placeholder="RESET TUGAS"
              />
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => { setShowResetTugasConfirm(false); setResetTugasInput(''); }} className="btn-outline">Batal</button>
              <button
                onClick={resetTugasData}
                disabled={resetTugasInput !== 'RESET TUGAS'}
                className="inline-flex items-center gap-2 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-medium disabled:opacity-40"
              >
                <RotateCcw size={14} /> Ya, Reset Sekarang
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Section: Kelola Akun Anggota ── */}
      {(() => {
        const filteredUsers = users.filter(u =>
          !userSearch ||
          u.nama_panggilan?.toLowerCase().includes(userSearch.toLowerCase()) ||
          u.nickname?.toLowerCase().includes(userSearch.toLowerCase())
        );
        return (
          <section className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm overflow-hidden">
            <div className="flex items-center gap-3 px-6 py-4 border-b border-gray-100 dark:border-slate-800 bg-gradient-to-r from-slate-50 to-gray-50 dark:from-slate-800 dark:to-slate-800/80">
              <div className="p-2 bg-slate-100 dark:bg-slate-800 rounded-lg"><Users className="text-slate-600 dark:text-slate-300" size={20}/></div>
              <div>
                <h2 className="font-semibold text-gray-900 dark:text-white">Kelola Akun Anggota</h2>
                <p className="text-xs text-gray-500 dark:text-slate-400">Reset password individual atau hapus akun</p>
              </div>
            </div>
            <div className="px-6 py-4 space-y-3">
              <div className="relative">
                <input className="input pl-9 w-full text-sm" placeholder="Cari nama / nickname..."
                  value={userSearch} onChange={e => setUserSearch(e.target.value)}/>
                <Users size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500"/>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 dark:bg-slate-800 text-xs text-gray-500 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2 text-left">Nama</th>
                      <th className="px-3 py-2 text-left">Lingkungan</th>
                      <th className="px-3 py-2 text-left">Role</th>
                      <th className="px-3 py-2 text-left">Status</th>
                      <th className="px-3 py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                    {filteredUsers.slice(0, 50).map((u: any) => (
                      <tr key={u.id} className="hover:bg-gray-50 dark:hover:bg-slate-800/50">
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-gray-900 dark:text-slate-100">{u.nama_panggilan}</div>
                          <div className="text-xs text-gray-400 dark:text-slate-400">@{u.nickname}</div>
                        </td>
                        <td className="px-3 py-2.5 text-gray-500 dark:text-slate-300 text-xs">{u.lingkungan}</td>
                        <td className="px-3 py-2.5 text-xs text-gray-500 dark:text-slate-300">{u.role?.replace('_',' ')}</td>
                        <td className="px-3 py-2.5">
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                            u.status === 'Active' ? 'bg-green-100 dark:bg-green-950/80 text-green-700 dark:text-green-300' :
                            u.status === 'Pending' ? 'bg-yellow-100 dark:bg-yellow-950/80 text-yellow-700 dark:text-yellow-300' :
                            'bg-red-100 dark:bg-red-950/80 text-red-700 dark:text-red-300'
                          }`}>{u.status}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="flex items-center gap-1.5 justify-end">
                            {u.role !== 'Administrator' && (
                              <button
                                onClick={() => resetSinglePassword(u.id)}
                                disabled={resettingUserId === u.id}
                                className="text-xs px-2 py-1 rounded-lg bg-blue-50 dark:bg-slate-800 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-40"
                                title="Reset password"
                              >
                                {resettingUserId === u.id ? <Loader2 size={11} className="animate-spin"/> : <><KeyRound size={11} className="inline mr-0.5"/>Reset PW</>}
                              </button>
                            )}
                            {u.role !== 'Administrator' && (
                              <button
                                onClick={() => { setDeleteInput(''); setShowDeleteConfirm({ user: u }); }}
                                disabled={deletingUserId === u.id}
                                className="text-xs px-2 py-1 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-500 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 transition-colors disabled:opacity-40"
                                title="Hapus akun"
                              >
                                {deletingUserId === u.id ? <Loader2 size={11} className="animate-spin"/> : <><Trash2 size={11} className="inline mr-0.5"/>Hapus</>}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {filteredUsers.length > 50 && (
                <p className="text-xs text-gray-400 dark:text-slate-400 text-center">Tampil 50 dari {filteredUsers.length} — gunakan pencarian untuk menyaring</p>
              )}
            </div>
          </section>
        );
      })()}

      {/* ── Section: Konfigurasi Sistem ── */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="flex items-center gap-3 px-6 py-4 border-b border-gray-100 dark:border-slate-800 bg-gradient-to-r from-indigo-50 to-blue-50 dark:from-slate-800 dark:to-slate-800/80">
          <div className="p-2 bg-indigo-100 dark:bg-indigo-950/60 rounded-lg border border-indigo-200 dark:border-indigo-800/50">
            <Settings className="text-indigo-600 dark:text-indigo-400" size={20} />
          </div>
          <div>
            <h2 className="font-semibold text-gray-900 dark:text-white">Konfigurasi Sistem</h2>
            <p className="text-xs text-gray-500 dark:text-slate-400">Kelola window pendaftaran, daftar ulang, dan parameter sistem</p>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {Object.entries(CONFIG_GROUPS).map(([groupLabel, keys]) => (
            <div key={groupLabel}>
              <h3 className="text-sm font-semibold text-gray-700 dark:text-slate-200 mb-3 pb-1 border-b border-gray-100 dark:border-slate-800">
                {groupLabel}
              </h3>
              <div className="grid sm:grid-cols-2 gap-3">
                {keys.map(key => (
                  <div key={key}>
                    <label className="block text-xs font-medium text-gray-500 dark:text-slate-300 mb-1">{key}</label>
                    <div className="flex gap-2">
                      <input
                        className="input flex-1 text-sm font-mono"
                        value={configs[key] ?? ''}
                        onChange={e => setConfigs(c => ({ ...c, [key]: e.target.value }))}
                        placeholder="—"
                        type={key.endsWith('_date') ? 'date' : 'text'}
                      />
                      <button
                        onClick={() => saveConfig(key, configs[key] ?? '')}
                        disabled={saving}
                        className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-medium transition-colors disabled:opacity-50"
                      >
                        <Save size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── Mass Reset Confirm Modal ── */}
      {showMassResetConfirm && (
        <div className="modal-overlay">
          <div className="modal-card max-w-md w-full p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-red-100 dark:bg-red-950/60 rounded-lg border border-red-200 dark:border-red-800/50"><KeyRound size={20} className="text-red-600 dark:text-red-400"/></div>
              <h3 className="font-bold text-lg text-gray-900 dark:text-white">Konfirmasi Mass Reset Password</h3>
            </div>
            <div className="bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/50 rounded-xl p-3 mb-4 text-sm text-red-700 dark:text-red-300">
              ⚠️ Tindakan ini akan mereset password SEMUA anggota (Active + Pending).
              Mereka perlu login ulang dengan password baru.
            </div>
            <p className="text-sm text-gray-600 dark:text-slate-300 mb-2">
              Ketik <code className="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono font-bold text-red-700 dark:text-red-400">RESET SEMUA</code> untuk konfirmasi:
            </p>
            <input
              type="text"
              className="input w-full mb-4 font-mono"
              placeholder="RESET SEMUA"
              value={massResetInput}
              onChange={e => setMassResetInput(e.target.value)}
              autoFocus
            />
            <div className="flex gap-2">
              <button
                onClick={massResetAllPasswords}
                disabled={massResetInput !== 'RESET SEMUA'}
                className="btn-primary flex-1 bg-red-600 hover:bg-red-700 disabled:opacity-40"
              >
                Ya, Reset Semua Password
              </button>
              <button onClick={() => setShowMassResetConfirm(false)} className="btn-secondary">Batal</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Account Confirm Modal ── */}
      {showDeleteConfirm && (
        <div className="modal-overlay">
          <div className="modal-card max-w-md w-full p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-red-100 dark:bg-red-950/60 rounded-lg border border-red-200 dark:border-red-800/50"><Trash2 size={20} className="text-red-600 dark:text-red-400"/></div>
              <h3 className="font-bold text-lg text-gray-900 dark:text-white">Hapus Akun</h3>
            </div>
            <div className="bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/50 rounded-xl p-3 mb-4 text-sm text-red-700 dark:text-red-300">
              ⚠️ Akun <strong>{showDeleteConfirm.user?.nama_panggilan}</strong> (@{showDeleteConfirm.user?.nickname}) akan dihapus/dinonaktifkan permanen.
            </div>
            <p className="text-sm text-gray-600 dark:text-slate-300 mb-2">
              Ketik <code className="bg-gray-100 dark:bg-slate-800 px-1.5 py-0.5 rounded font-mono font-bold text-red-700 dark:text-red-400">hapus {showDeleteConfirm.user?.nickname}</code> untuk konfirmasi:
            </p>
            <input
              type="text"
              className="input w-full mb-4 font-mono"
              placeholder={`hapus ${showDeleteConfirm.user?.nickname}`}
              value={deleteInput}
              onChange={e => setDeleteInput(e.target.value)}
              autoFocus
            />
            <div className="flex gap-2">
              <button
                onClick={() => deleteUserAccount(showDeleteConfirm.user.id)}
                disabled={deleteInput !== `hapus ${showDeleteConfirm.user?.nickname}`}
                className="btn-primary flex-1 bg-red-600 hover:bg-red-700 disabled:opacity-40"
              >
                Hapus Akun
              </button>
              <button onClick={() => { setShowDeleteConfirm(null); setDeleteInput(''); }} className="btn-secondary">Batal</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Per-user Reset Result ── */}
      {singleResetResult && (
        <div className="modal-overlay">
          <div className="modal-card max-w-sm w-full p-6">
            <CheckCircle2 size={36} className="text-green-500 mx-auto mb-3"/>
            <h3 className="font-bold text-center text-lg text-gray-900 dark:text-white mb-1">Password Berhasil Direset</h3>
            <p className="text-center text-sm text-gray-500 dark:text-slate-400 mb-4">Password baru:</p>
            <div className="bg-gray-100 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl px-4 py-3 font-mono text-center text-xl font-bold tracking-widest text-gray-800 dark:text-slate-100 mb-4">
              {singleResetResult.password}
            </div>
            <p className="text-xs text-gray-400 dark:text-slate-400 text-center mb-4">Salin dan kirim ke anggota via WhatsApp sebelum menutup jendela ini.</p>
            <div className="flex gap-2">
              <button
                onClick={() => { navigator.clipboard.writeText(singleResetResult.password); toast.success('Disalin!'); }}
                className="btn-outline flex-1 gap-1"
              >
                <ClipboardCopy size={14}/> Salin
              </button>
              <button onClick={() => setSingleResetResult(null)} className="btn-secondary">Tutup</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal Daftar Anggota Belum Daftar Ulang ── */}
      {showPendingModal && (
        <div className="modal-overlay">
          <div className="modal-card w-full max-w-2xl p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-orange-100 dark:bg-orange-950/60 rounded-lg border border-orange-200 dark:border-orange-800/50">
                  <Users className="text-orange-600 dark:text-orange-400" size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 dark:text-white">
                    Belum Daftar Ulang ({pendingReregUsers.length} Anggota)
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-slate-400">Periode {reregYear}</p>
                </div>
              </div>
              <button onClick={() => setShowPendingModal(false)} className="btn-ghost p-1.5">
                <X size={18} />
              </button>
            </div>

            <div className="flex gap-2 flex-wrap items-center justify-between">
              <div className="relative flex-1 min-w-48">
                <input
                  className="input pl-8 w-full text-xs"
                  placeholder="Cari nama atau lingkungan..."
                  value={pendingSearch}
                  onChange={e => setPendingSearch(e.target.value)}
                />
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => copyPendingReregText('names')}
                  className="px-3 py-1.5 bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-200 hover:bg-gray-200 dark:hover:bg-slate-700 text-xs font-semibold rounded-lg flex items-center gap-1 transition-all"
                >
                  <ClipboardCopy size={13} /> Copy Nama Saja
                </button>
                <button
                  onClick={() => copyPendingReregText('wa')}
                  className="px-3 py-1.5 bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1 shadow-sm transition-all"
                >
                  <ClipboardCopy size={13} /> Copy Format WA
                </button>
                <button
                  onClick={exportPendingReregExcel}
                  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1 shadow-sm transition-all"
                >
                  <FileSpreadsheet size={13} /> Export Excel
                </button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1 border border-gray-100 dark:border-slate-800 rounded-xl">
              <table className="tbl text-xs w-full">
                <thead>
                  <tr>
                    <th className="w-8">#</th>
                    <th>Nama</th>
                    <th>Lingkungan</th>
                    <th>Kontak</th>
                    <th className="text-right">Pengingat</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingReregUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="text-center py-8 text-gray-400 dark:text-slate-400">
                        🎉 Semua anggota aktif sudah daftar ulang!
                      </td>
                    </tr>
                  ) : (
                    pendingReregUsers
                      .filter(u => !pendingSearch || u.nama_panggilan?.toLowerCase().includes(pendingSearch.toLowerCase()) || u.lingkungan?.toLowerCase().includes(pendingSearch.toLowerCase()))
                      .map((u, i) => {
                        const hp = u.hp_anak || u.hp_ortu || '';
                        const cleanHp = hp.replace(/\D/g, '');
                        const phone = cleanHp.startsWith('0') ? '62' + cleanHp.slice(1) : cleanHp;
                        const waMsg = encodeURIComponent(`Halo ${u.nama_panggilan || u.nickname}, jangan lupa untuk segera melakukan Daftar Ulang SIGMA Misdinar periode ${reregYear} ya! Melalui link: sigma-krsoba.vercel.app. Terima kasih 🙏`);
                        return (
                          <tr key={u.id}>
                            <td className="font-mono text-gray-400 dark:text-slate-400">{i + 1}</td>
                            <td>
                              <div className="font-semibold text-gray-900 dark:text-slate-100">{u.nama_panggilan || u.nama_lengkap}</div>
                              <div className="text-gray-400 dark:text-slate-400 text-[11px]">@{u.nickname}</div>
                            </td>
                            <td className="text-gray-500 dark:text-slate-300">{u.lingkungan || '—'}</td>
                            <td className="text-gray-500 dark:text-slate-300 font-mono text-[11px]">{hp || '—'}</td>
                            <td className="text-right">
                              {phone ? (
                                <a
                                  href={`https://wa.me/${phone}?text=${waMsg}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] bg-green-50 dark:bg-emerald-950/60 text-green-700 dark:text-emerald-300 border border-green-200 dark:border-emerald-800/50 px-2 py-1 rounded-md hover:bg-green-100 dark:hover:bg-emerald-900/60 transition-colors"
                                >
                                  <MessageCircle size={11} /> Ingatkan
                                </a>
                              ) : (
                                <span className="text-gray-400 text-[11px]">Tidak ada HP</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
