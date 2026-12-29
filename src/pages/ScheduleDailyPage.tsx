import React, { useState, useEffect, useRef, useCallback } from 'react';
import { supabase as supabaseTyped } from '../lib/supabase';
const supabase = supabaseTyped as any;
import { useAuth } from '../contexts/AuthContext';
import { formatDate, getLiturgyClass, LITURGY_COLORS } from '../lib/utils';
import { effectiveDate, massSlots } from '../lib/swapUtils';
import { availabilityWindow } from '../lib/availability';
import { allocateDuties, loadDutyRotation } from '../lib/dutyRotation';
import { trainingSessions } from '../lib/trainingSessions';
import { getLiturgiByDate, getLiturgiByMonth, HARI_RAYA_NO_HARIAN, getFirstFriday, getSabtuImam } from '../lib/liturgiData2026';
import { fetchGcatholicMonth, clearGcatholicCache } from '../lib/gcatholicUtils';
import { LiturgyBadge } from '../components/ui/LiturgyBadge';
import { toPng } from 'html-to-image';
import {
  CalendarDays, Download, Zap, ChevronLeft, ChevronRight,
  Bell, CheckCircle, XCircle, Clock, RefreshCw, Users,
  AlertTriangle, FileEdit, Globe, Check, X, Edit2, Search, Church,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/ui/Pagination';

const WARNA_OPTIONS = ['Hijau','Merah','Putih','Ungu','MerahMuda','Hitam'];
const MONTHS = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];

// Build perayaan string:
//   1. LITURGI_2026 verified data (Sundays / HR with official parish names)
//   2. imankatolik name for non-feria entries (includes week number for feria days)
//   3. Season label fallback when GCatholic is unavailable
function buildPerayaan(dateStr: string, namaHari: string, gcEntry?: any): string {
  const explicit = getLiturgiByDate(dateStr);
  if (explicit?.name) return `${namaHari} — ${explicit.name}`;
  if (gcEntry?.name) {
    const isFeria = /^hari biasa|^hari minggu/i.test(gcEntry.name) || (gcEntry.rank ?? 5) >= 5;
    return isFeria ? gcEntry.name : `${namaHari} — ${gcEntry.name}`;
  }
  return getLiturgicalLabel(dateStr, namaHari);
}

// ── Liturgical season color (falls back to explicit feast day data) ──
function getLiturgicalSeasonColor(dateStr: string): string {
  const explicit = getLiturgiByDate(dateStr);
  if (explicit?.color) return explicit.color;
  if (dateStr >= '2026-01-01' && dateStr <= '2026-01-11') return 'Putih';   // Natal — Pembaptisan Tuhan
  if (dateStr >= '2026-02-18' && dateStr <= '2026-04-01') return 'Ungu';    // Prapaskah
  if (dateStr >= '2026-04-04' && dateStr <= '2026-05-23') return 'Putih';   // Masa Paskah
  if (dateStr >= '2026-11-29' && dateStr <= '2026-12-24') return 'Ungu';    // Adven
  if (dateStr >= '2026-12-25')                            return 'Putih';   // Natal
  return 'Hijau';
}

function getLiturgicalLabel(dateStr: string, namaHari: string): string {
  const explicit = getLiturgiByDate(dateStr);
  if (explicit?.name) return `${namaHari} — ${explicit.name}`;
  if (dateStr >= '2026-02-18' && dateStr <= '2026-04-01') return `${namaHari} Pekan Prapaskah`;
  if (dateStr >= '2026-04-04' && dateStr <= '2026-05-23') return `${namaHari} Pekan Paskah`;
  if (dateStr >= '2026-11-29' && dateStr <= '2026-12-24') return `${namaHari} Pekan Adven`;
  if (dateStr >= '2026-12-25')                            return `${namaHari} Masa Natal`;
  return namaHari;
}
const HARI   = ['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];

function lastDayOfMonth(year: any, month: any) { return new Date(year, month, 0).getDate(); }
function toLocalISO(date: any) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function getWeekdays(year: any, month: any) {
  const days = [];
  const total = lastDayOfMonth(year, month);
  for (let d = 1; d <= total; d++) {
    const date = new Date(year, month - 1, d);
    const dow  = date.getDay();
    if (dow >= 1 && dow <= 6) days.push({ date: toLocalISO(date), dow }); // Senin–Sabtu
  }
  return days;
}

const OPTIN_LABELS: Record<string, { label: string; color: string; icon: string }> = {
  Bisa:       { label: 'Bisa',       color: 'badge-green',  icon: '✅' },
  Tidak_Bisa: { label: 'Tidak Bisa', color: 'badge-red',    icon: '❌' },
  Pas_Libur:  { label: 'Pas Libur',  color: 'badge-yellow', icon: '🏖️' },
};

export function convertGoogleDriveUrl(url: string | null | undefined): string {
  if (!url) return '';
  const trimmed = url.trim();
  const match = trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/) || trimmed.match(/id=([a-zA-Z0-9_-]+)/);
  if (match && match[1]) {
    return `https://lh3.googleusercontent.com/d/${match[1]}`;
  }
  return trimmed;
}

function parseRomoFromNote(draftNote: string | null): { nama: string; foto: string } {
  if (!draftNote) return { nama: '', foto: '' };
  const m = draftNote.match(/Romo:\s*([^|]*)\|?(.*)/i);
  if (!m) return { nama: draftNote.startsWith('Romo') ? draftNote : '', foto: '' };
  return { nama: (m[1] || '').trim(), foto: convertGoogleDriveUrl((m[2] || '').trim()) };
}

// ═══════════════════════════════════════════════════════════════
export function ScheduleDailyPage() {
  const { profile, isPengurus } = useAuth();
  const canOptInAsPetugas = !!profile && profile.status === 'Active' && !profile.is_suspended
    && (!isPengurus || profile.role === 'Pengurus');

  const [tab,      setTab]      = useState('jadwal');
  const [month,    setMonth]    = useState(new Date().getMonth() + 1);
  const [year,     setYear]     = useState(new Date().getFullYear());
  const [events,   setEvents]   = useState<any[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [generating, setGen]    = useState(false);
  const [progress, setProgress] = useState<{ label: string; current: number; total: number } | null>(null);

  // Opt-in & PIC Availability
  const [myOptin,      setMyOptin]    = useState<any>(null);
  const [optinList,    setOptinList]  = useState<any[]>([]);
  const [loadingOpt,   setLoadingOpt] = useState(false);
  const [editOptinId,  setEditOptinId]= useState<any>(null);  // user_id yang sedang diedit pengurus
  const [searchOptin,  setSearchOptin]= useState('');
  const [picWeeklyAvail, setPicWeeklyAvail] = useState<Record<string, Record<number, string>>>({});
  const [availWeekFilter, setAvailWeekFilter] = useState<number | 0>(0);

  const tableRef = useRef(null);
  const [editModal,    setEditModal]    = useState<{ ev: any; assignments: any[]; pic: any | null } | null>(null);
  const [editFields,   setEditFields]   = useState({ perayaan: '', warna_liturgi: 'Hijau', romo_nama: '', romo_foto_url: '' });
  const [allUsers,     setAllUsers]     = useState<any[]>([]);
  const [picUsers,     setPicUsers]     = useState<any[]>([]);
  const [addUserId,    setAddUserId]    = useState('');
  const [editPicId,    setEditPicId]    = useState('');
  const [savingEdit,   setSavingEdit]   = useState(false);
  const [pngModal,     setPngModal]     = useState(false);
  const [exportingPng, setExportingPng] = useState(false);

  // Load PIC weekly availability from localStorage / state
  useEffect(() => {
    try {
      const stored = localStorage.getItem(`sigma_pic_avail_${year}_${month}`);
      if (stored) setPicWeeklyAvail(JSON.parse(stored));
      else setPicWeeklyAvail({});
    } catch (e) {
      console.error(e);
    }
  }, [year, month]);

  function savePicAvailability(userId: string, weekNum: number, status: string) {
    setPicWeeklyAvail(prev => {
      const userObj = prev[userId] || {};
      const next = { ...prev, [userId]: { ...userObj, [weekNum]: status } };
      try {
        localStorage.setItem(`sigma_pic_avail_${year}_${month}`, JSON.stringify(next));
      } catch (e) { console.error(e); }
      return next;
    });
  }

  const {open:isOptinWindow,start,end} = availabilityWindow();
  const [nextYear,nextMonth] = start.split('-').map(Number);
  const [excluded,setExcluded] = useState<string[]>([]);
  const [transport,setTransport] = useState(false);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    const padM    = String(month).padStart(2,'0');
    const start   = `${year}-${padM}-01`;
    const lastDay = lastDayOfMonth(year, month);
    const end     = `${year}-${padM}-${String(lastDay).padStart(2,'0')}`;
    const { data, error } = await supabase
      .from('events')
      .select(`*, assignments(user_id, users(nama_lengkap, nama_panggilan, lingkungan, pendidikan, foto_url)), event_pics(id, slot, nama, hp, urutan)`)
      .eq('tipe_event', 'Misa_Harian')
      .gte('tanggal_tugas', start)
      .lte('tanggal_tugas', end)
      .order('tanggal_tugas');
    if (error) toast.error('Gagal load: ' + error.message);
    setEvents(data || []);
    setLoading(false);
  }, [month, year]);

  useEffect(() => { loadEvents(); }, [loadEvents]);
  useEffect(() => { if (tab === 'optin') loadOptinList(); }, [tab, month, year]);
  useEffect(() => {
    if (!profile) return;
    supabase.from('misa_harian_availability')
      .select('status, tanggal_tidak_bisa, transport_confirmed')
      .eq('user_id', profile.id)
      .eq('tahun', nextYear).eq('bulan', nextMonth)
      .maybeSingle()
      .then(({ data }: any) => {setMyOptin(data);setTransport(!!data?.transport_confirmed);setExcluded(data?.tanggal_tidak_bisa || []);});
  }, [profile, nextMonth, nextYear]);

  async function loadOptinList() {
    setLoadingOpt(true);
    const { data: users } = await supabase
      .from('users')
      .select('id, nickname, nama_panggilan, lingkungan, pendidikan, is_tarakanita')
      .eq('status', 'Active').order('nama_panggilan');
    const { data: optins } = await supabase
      .from('misa_harian_availability')
      .select('user_id, status, tanggal_tidak_bisa, transport_confirmed')
      .eq('tahun', nextYear).eq('bulan', nextMonth);
    const optinMap: Record<string,any> = {};
    (optins || []).forEach((o: any) => { optinMap[o.user_id] = o; });
    setOptinList((users || []).map((u: any) => ({ ...u, optin: optinMap[u.id] || null })));
    setLoadingOpt(false);
  }

  // ── Simpan opt-in (user sendiri) ────────────────────────
  async function saveOptin(status: any) {
    if (!profile || !isOptinWindow) return;
    if(status==='Bisa' && !transport){toast.error('Pastikan transport lebih dulu'); return;}
    const { error } = await supabase.from('misa_harian_availability').upsert({
      user_id: profile.id, transport_confirmed: status==='Bisa' && transport, tanggal_tidak_bisa:excluded, tahun: nextYear, bulan: nextMonth, status,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,tahun,bulan' });
    if (error) { toast.error(error.message); return; }
    setMyOptin({ status });
    toast.success(`Opt-in: ${OPTIN_LABELS[status]?.label}`);
  }

  // ── Edit opt-in oleh Pengurus/Admin untuk user lain ─────
  async function saveOptinForUser(userId: any, status: any) {
    const { error } = await supabase.from('misa_harian_availability').upsert({
      user_id: userId, transport_confirmed:false, tahun: nextYear, bulan: nextMonth, status,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,tahun,bulan' });
    if (error) { toast.error(error.message); return; }
    // Update local state
    setOptinList((list: any) => list.map((u: any) =>
      u.id === userId ? { ...u, optin: { ...u.optin, status,transport_confirmed:false } } : u
    ));
    setEditOptinId(null);
    toast.success('Status opt-in diperbarui');
  }

  // ── Bulk set: set semua yang belum isi ──────────────────
  async function bulkSetOptin(status: any) {
    const belumIsi = optinList.filter((u: any) => !u.optin);
    if (!belumIsi.length) { toast('Semua sudah mengisi opt-in'); return; }
    if (!confirm(`Set ${belumIsi.length} anggota yang belum isi ke "${OPTIN_LABELS[status]?.label}"?`)) return;

    const upserts = belumIsi.map((u: any) => ({
      user_id: u.id, tahun: nextYear, bulan: nextMonth, status,
      updated_at: new Date().toISOString(),
    }));
    const { error } = await supabase.from('misa_harian_availability').upsert(upserts, { onConflict: 'user_id,tahun,bulan' });
    if (error) { toast.error(error.message); return; }
    toast.success(`${belumIsi.length} anggota di-set ke ${OPTIN_LABELS[status]?.label}`);
    loadOptinList();
  }

  // ── Edit event (perayaan, warna, petugas, PIC, Romo) ──────────
  async function openEdit(ev: any) {
    const romo = parseRomoFromNote(ev.draft_note);
    setEditFields({
      perayaan: ev.perayaan || '',
      warna_liturgi: ev.warna_liturgi || 'Hijau',
      romo_nama: romo.nama,
      romo_foto_url: romo.foto,
    });
    const pic = (ev.event_pics || []).find((p: any) => p.slot === 1) || null;
    setEditModal({ ev, assignments: ev.assignments || [], pic });
    setEditPicId('');
    const [usersRes, pengurusRes] = await Promise.all([
      allUsers.length ? Promise.resolve({ data: allUsers }) :
        supabase.from('users').select('id, nama_panggilan, nickname, lingkungan, foto_url').eq('status', 'Active').order('nama_panggilan'),
      picUsers.length ? Promise.resolve({ data: picUsers }) :
        supabase.from('users').select('id, nama_panggilan, hp_anak, hp_ortu, foto_url, role').in('role', ['Administrator','Pengurus','Pendamping','Pelatih']).eq('status', 'Active').order('nama_panggilan'),
    ]);
    if (!allUsers.length && usersRes.data) setAllUsers(usersRes.data as any[]);
    if (!picUsers.length && pengurusRes.data) setPicUsers(pengurusRes.data as any[]);
  }

  async function saveEdit() {
    if (!editModal) return;
    setSavingEdit(true);
    const draftNote = editFields.romo_nama
      ? `Romo: ${editFields.romo_nama}|${editFields.romo_foto_url || ''}`
      : editModal.ev.draft_note;

    const { error } = await supabase.from('events').update({
      perayaan:      editFields.perayaan,
      warna_liturgi: editFields.warna_liturgi,
      draft_note:    draftNote,
    }).eq('id', editModal.ev.id);
    setSavingEdit(false);
    if (error) { toast.error(error.message); return; }
    toast.success('Event diperbarui');
    setEditModal(null);
    loadEvents();
  }

  async function removeAssignment(userId: string) {
    if (!editModal) return;
    const {error}=await supabase.from('assignments').delete()
      .eq('event_id', editModal.ev.id).eq('user_id', userId);
    if(error){toast.error(error.message);return;}
    setEditModal(m => m ? { ...m, assignments: m.assignments.filter((a: any) => a.user_id !== userId) } : null);
  }

  async function addAssignment() {
    if (!editModal || !addUserId) return;
    const pos = editModal.assignments.length + 1;
    const { error } = await supabase.from('assignments').insert({
      event_id: editModal.ev.id, user_id: addUserId, slot_number: 1, position: pos,
    });
    if (error) { toast.error(error.message); return; }
    const user = allUsers.find(u => u.id === addUserId);
    setEditModal(m => m ? { ...m, assignments: [...m.assignments, { user_id: addUserId, users: user }] } : null);
    setAddUserId('');
  }

  // ── Individual publish / unpublish ──────────────────────
  async function togglePublish(ev: any) {
    const goPublish = ev.is_draft;
    const { error } = await supabase.from('events').update({
      is_draft: !goPublish,
      ...(goPublish ? { published_at: new Date().toISOString() } : {}),
    }).eq('id', ev.id);
    if (error) { toast.error(error.message); return; }
    toast.success(goPublish ? 'Published ✅' : 'Dikembalikan ke Draft');
    loadEvents();
  }

  // ── Fix liturgi: recalculate warna + perayaan using fresh GCatholic data ──
  async function fixLiturgi() {
    if (!events.length) return;
    if (!confirm(`Recalculate warna liturgi & perayaan untuk semua ${events.length} event ${MONTHS[month-1]} ${year}?`)) return;
    const total = events.length;
    try {
      // Always fetch fresh data — clear cache so we get latest GCatholic
      clearGcatholicCache(year, month);
      setProgress({ label: 'Mengambil data liturgi GCatholic...', current: 0, total });
      const liturgiMap = await fetchGcatholicMonth(year, month, supabase);

      let updated = 0, failed = 0;
      for (let i = 0; i < events.length; i++) {
        setProgress({ label: 'Memperbarui warna & perayaan...', current: i, total });
        const ev          = events[i];
        const d           = new Date(ev.tanggal_tugas + 'T00:00:00');
        const namaHari    = HARI[d.getDay()];
        const gcEntry     = liturgiMap.get(ev.tanggal_tugas);
        const newWarna    = gcEntry?.color || getLiturgicalSeasonColor(ev.tanggal_tugas);
        const newPerayaan = buildPerayaan(ev.tanggal_tugas, namaHari, gcEntry);
        const { error }   = await supabase.from('events')
          .update({ warna_liturgi: newWarna, perayaan: newPerayaan })
          .eq('id', ev.id);
        if (error) { failed++; console.error('fixLiturgi', ev.tanggal_tugas, error.message); }
        else updated++;
      }
      setProgress({ label: 'Selesai!', current: total, total });
      if (failed) toast.error(`${failed} gagal. ${updated} berhasil diperbarui.`, { duration: 5000 });
      else toast.success(`${updated} event diperbarui dengan warna liturgi terbaru ✅`);
      loadEvents();
    } finally {
      setProgress(null);
    }
  }

  // ── Hapus semua Misa Harian bulan ini ───────────────────
  async function deleteAllHarian() {
    if (!events.length) { toast('Tidak ada event untuk dihapus'); return; }
    if (!confirm(`⚠️ HAPUS SEMUA ${events.length} event Misa Harian ${MONTHS[month-1]} ${year}?\nTermasuk semua petugas & PIC. Tidak bisa dibatalkan!`)) return;
    const ids = events.map((e: any) => e.id);
    await supabase.from('assignments').delete().in('event_id', ids);

    const { error } = await supabase.from('events').delete().in('id', ids);
    if (error) { toast.error('Gagal hapus: ' + error.message); return; }
    toast.success(`${ids.length} event dihapus`);
    loadEvents();
  }

  // ── Set / remove PIC via modal ───────────────────────────
  async function savePIC() {
    if (!editModal || !editPicId) return;
    const user = picUsers.find((u: any) => u.id === editPicId);
    if (!user) return;
    const { error } = await supabase.rpc('assign_slot_pics', {
      p_event: editModal.ev.id, p_rows: [{slot:1, urutan:1, account_id:user.id}],
    });
    if (error) { toast.error(error.message); return; }
    setEditModal(m => m ? { ...m, pic: { slot: 1, nama: user.nama_panggilan, hp: user.hp_anak || user.hp_ortu || null } } : null);
    setEditPicId('');
    toast.success('PIC diperbarui');
  }

  async function removePIC() {
    if (!editModal) return;
    const { error } = await supabase.rpc('assign_slot_pics', { p_event:editModal.ev.id, p_rows:[] });
    if (error) { toast.error(error.message); return; }
    setEditModal(m => m ? { ...m, pic: null } : null);
    toast.success('PIC dihapus');
  }

  // ── Export Excel — HTML-as-XLS with liturgy colors & weekly grouping ──
  function romanToInt(s: string): number {
    const m: Record<string,number> = {I:1,V:5,X:10,L:50,C:100,D:500,M:1000};
    return [...s].reduce((acc,c,i,a) => {
      const cur=m[c],nxt=m[a[i+1]]; return acc+(nxt&&cur<nxt?-cur:cur);
    },0);
  }
  function weekLabel(mondayISO: string): string {
    const mon = new Date(mondayISO + 'T00:00:00');
    const sun = new Date(mon); sun.setDate(mon.getDate()-1);
    const lit = getLiturgiByDate(toLocalISO(sun));
    if (lit?.name) {
      const p = lit.name.split(' ').filter((w:string) => w !== 'Minggu' && w !== 'HR.' && w !== 'HR');
      if (p[0] === 'Biasa' && p[1]) return `PEKAN BIASA KE ${romanToInt(p[1])}`;
      return 'PEKAN ' + p.join(' ').toUpperCase();
    }
    const w = getLiturgicalSeasonColor(mondayISO);
    if (w==='Ungu'&&mondayISO>='2026-11-29') return 'PEKAN ADVEN';
    if (w==='Ungu') return 'PEKAN PRAPASKAH';
    if (w==='Putih'&&mondayISO>='2026-04-04') return 'PEKAN PASKAH';
    if (w==='Putih') return 'PEKAN NATAL';
    return 'PEKAN BIASA';
  }

  function exportExcel() {
    if (!events.length) { toast('Tidak ada data'); return; }

    const MONTHS_ID = ['JANUARI','FEBRUARI','MARET','APRIL','MEI','JUNI',
                        'JULI','AGUSTUS','SEPTEMBER','OKTOBER','NOVEMBER','DESEMBER'];
    const LITURGY_BG: Record<string,string> = {
      Hijau:'#c6efce', Merah:'#ffc7ce', Putih:'#ffeb9c',
      Ungu:'#ddd0f0', MerahMuda:'#fce4ec', Hitam:'#d9d9d9',
    };
    const LITURGY_FG: Record<string,string> = {
      Hijau:'#1a5c2a', Merah:'#721c24', Putih:'#7d5a00',
      Ungu:'#4a1f6e', MerahMuda:'#880e4f', Hitam:'#343a40',
    };

    // Group by ISO week (Monday)
    const weekMap = new Map<string,any[]>();
    events.forEach(ev => {
      const d=new Date(ev.tanggal_tugas+'T00:00:00'), dow=d.getDay();
      const mon=new Date(d); mon.setDate(d.getDate()+(dow===0?-6:1-dow));
      const k=toLocalISO(mon);
      if(!weekMap.has(k)) weekMap.set(k,[]);
      weekMap.get(k)!.push(ev);
    });

    const TD  = 'border:1px solid #000;';
    const TDC = TD+'text-align:center;';

    let html = `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>
<table border="1" cellspacing="0" cellpadding="5" style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:11px;">`;

    for (const [monISO, wkEvents] of weekMap) {
      html += `<tr><td colspan="4" style="${TDC}font-weight:bold;font-size:13px;padding:8px;">${weekLabel(monISO)}</td></tr>`;
      html += `<tr>
        <td style="${TDC}font-weight:bold;background:#d9d9d9;width:130px;">TANGGAL/WARNA<br>LITURGI</td>
        <td style="${TDC}font-weight:bold;background:#d9d9d9;">NAMA LENGKAP</td>
        <td style="${TDC}font-weight:bold;background:#d9d9d9;">PANGGILAN</td>
        <td style="${TDC}font-weight:bold;background:#d9d9d9;">LINGKUNGAN</td></tr>`;

      for (const ev of wkEvents) {
        const d = new Date(ev.tanggal_tugas+'T00:00:00');
        const hari = HARI[d.getDay()].toUpperCase();
        const tgl  = `${d.getDate()} ${MONTHS_ID[d.getMonth()]} ${d.getFullYear()}`;
        const warna = ev.warna_liturgi || getLiturgicalSeasonColor(ev.tanggal_tugas);
        const bg = LITURGY_BG[warna]||'#ffffff', fg = LITURGY_FG[warna]||'#000';
        const asgns = ev.assignments||[];
        const pic   = (ev.event_pics||[]).find((p:any)=>p.slot===1);
        const picLine = pic ? `<br><b>PIC: ${pic.nama.toUpperCase()}</b>` : '';
        const rs = Math.max(asgns.length,1);
        const lcell = `background:${bg};color:${fg};${TDC}vertical-align:middle;font-weight:bold;`;
        const lcontent = `${hari}<br>${tgl}${picLine}`;

        if (!asgns.length) {
          html += `<tr><td style="${lcell}">${lcontent}</td>
            <td colspan="3" style="${TD}text-align:center;font-style:italic;color:#999;">(Kosong)</td></tr>`;
        } else {
          asgns.forEach((a:any,i:number) => {
            html += `<tr>`;
            if(i===0) html += `<td rowspan="${rs}" style="${lcell}">${lcontent}</td>`;
            html += `<td style="${TD}">${a.users?.nama_lengkap||a.users?.nama_panggilan||'—'}</td>`;
            html += `<td style="${TD}">${a.users?.nama_panggilan||'—'}</td>`;
            html += `<td style="${TD}">${a.users?.lingkungan||'—'}</td></tr>`;
          });
        }
      }
      html += `<tr><td colspan="4" style="height:8px;border:none;"></td></tr>`;
    }

    html += `</table></body></html>`;
    const blob = new Blob([html],{type:'application/vnd.ms-excel;charset=utf-8'});
    const url  = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `jadwal-harian-${MONTHS[month-1]}-${year}.xls`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
    toast.success('File Excel berhasil diunduh!');
  }

  // ── Generate Jadwal Harian ───────────────────────────────
  async function generateHarian() {
    setGen(true);
    try {
      setProgress({ label: 'Menyiapkan pool petugas...', current: 0, total: 1 });
      const padM = String(month).padStart(2, '0');
      const [optinResult, rotation, picResult] = await Promise.all([
        supabase.from('misa_harian_availability')
          .select('user_id,status,tanggal_tidak_bisa,transport_confirmed')
          .eq('tahun',year).eq('bulan',month).eq('status','Bisa').eq('transport_confirmed',true),
        loadDutyRotation(supabase),
        supabase.from('users')
          .select('id, nama_panggilan, hp_anak, hp_ortu')
          .in('role', ['Administrator','Pengurus'])
          .eq('status', 'Active')
          .eq('dapat_pic_harian', true)
          .order('nama_panggilan'),
      ]);
      const poolError = optinResult.error || picResult.error;
      if (poolError) throw poolError;
      const { data: optins } = optinResult;
      const {data:pengurusPool} = picResult;
      const optedIn = new Set((optins||[]).map((o:any)=>o.user_id));
      const pool = rotation.members.filter(u=>optedIn.has(u.id));
      let vacancies=0;
      const tidakBisaMap: Record<string,any> = {};
      (optins||[]).forEach((o: any) => { if (o.tanggal_tidak_bisa) tidakBisaMap[o.user_id] = o.tanggal_tidak_bisa; });

      setProgress({ label: 'Mengambil data liturgi GCatholic...', current: 0, total: 1 });
      const liturgiMap = await fetchGcatholicMonth(year, month, supabase);

      // Batch-check existing events (1 query, not 1 per day)
      const { data: existingEvs } = await supabase.from('events')
        .select('tanggal_tugas')
        .eq('tipe_event', 'Misa_Harian')
        .gte('tanggal_tugas', `${year}-${padM}-01`)
        .lte('tanggal_tugas', `${year}-${padM}-${String(lastDayOfMonth(year, month)).padStart(2,'0')}`);
      const existingDates = new Set((existingEvs || []).map((e: any) => e.tanggal_tugas));

      const weekdays    = getWeekdays(year, month);
      const firstFriday = getFirstFriday(year, month);
      const sabtuImam   = getSabtuImam(year, month);
      const workdays    = weekdays.filter(({ date }) =>
        !HARI_RAYA_NO_HARIAN.includes(date) &&
        date !== firstFriday &&
        date !== sabtuImam &&
        !existingDates.has(date)
      );

      setProgress({ label: 'Membuat jadwal misa harian...', current: 0, total: workdays.length });
      let picIdx = 0, created = 0, skipped = weekdays.length - workdays.length;

      for (let wi = 0; wi < workdays.length; wi++) {
        const { date, dow } = workdays[wi];
        setProgress({ label: 'Membuat jadwal misa harian...', current: wi, total: workdays.length });

        const namaHari = HARI[dow];
        const gcEntry  = liturgiMap.get(date);
        const perayaan = buildPerayaan(date, namaHari, gcEntry);
        const warna    = gcEntry?.color || getLiturgicalSeasonColor(date);

        const { data: ev, error: evErr } = await supabase.from('events').insert({
          nama_event:     perayaan.toUpperCase(),
          tipe_event:     'Misa_Harian',
          tanggal_tugas:  date,
          hari:           namaHari,
          perayaan,
          warna_liturgi:  warna,
          jumlah_misa:    1,
          status_event:   'Akan_Datang',
          is_draft:       true,
          gcatholic_fetched: true,
        }).select().single();
        if (evErr) throw evErr;
        const available=pool.filter(u=>!(tidakBisaMap[u.id]||[]).includes(date));
        const assigns=allocateDuties(available,[{slot:1,tanggal:date,jam:'07:00'}],rotation.bookings,rotation.rules,2)
          .map(a=>({...a,event_id:ev.id}));
        if(assigns.length){
          const {error}=await supabase.from('assignments').insert(assigns);
          if(error) throw error;
          rotation.bookings.push(...assigns.map(a=>({date,user_id:a.user_id})));
        }
        vacancies+=2-assigns.length;

        // Assign PIC from Pengurus pool (rotating)
        if (pengurusPool?.length) {
          const pic = pengurusPool[picIdx % pengurusPool.length];
          picIdx++;
          const { error: picError } = await supabase.rpc('assign_slot_pics', {
            p_event: ev.id, p_rows: [{slot:1, urutan:1, account_id:pic.id}],
          });
          if (picError) throw picError;
        }
        created++;
      }

      setProgress({ label: 'Selesai!', current: workdays.length, total: workdays.length });
      toast.success(`✅ ${created} event dibuat, ${vacancies} posisi kosong${skipped ? `, ${skipped} dilewati` : ''}!`);
      loadEvents();
    } catch (err: any) {
      toast.error('Gagal: ' + (err as any).message);
    } finally {
      setGen(false);
      setProgress(null);
    }
  }

  async function publishAllHarian() {
    const drafts = events.filter(e => e.is_draft);
    if (!drafts.length) { toast('Tidak ada draft'); return; }
    if (!confirm(`Publish ${drafts.length} event Misa Harian?`)) return;
    const { error } = await supabase.from('events')
      .update({ is_draft: false, published_at: new Date().toISOString() })
      .in('id', drafts.map(e => e.id));
    if (error) { toast.error(error.message); return; }
    toast.success(`${drafts.length} jadwal dipublish! ✅`);
    loadEvents();
  }

  function exportPNG() {
    if (!events.length) { toast('Tidak ada data'); return; }
    setPngModal(true);
  }

  function getWeeksMap(): Map<string, any[]> {
    const map = new Map<string, any[]>();
    events.forEach(ev => {
      const d = new Date(ev.tanggal_tugas + 'T00:00:00'), dow = d.getDay();
      const mon = new Date(d); mon.setDate(d.getDate() + (dow === 0 ? -6 : 1 - dow));
      const k = toLocalISO(mon);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(ev);
    });
    return map;
  }

  async function doExportPNG(weekKey: string | null) {
    setPngModal(false);
    setExportingPng(true);

    const MONTHS_ID = ['Januari','Februari','Maret','April','Mei','Juni',
                       'Juli','Agustus','September','Oktober','November','Desember'];
    const LBG: Record<string,string> = {
      Hijau:'#d4edda', Merah:'#fad7d7', Putih:'#fff9db',
      Ungu:'#e8d5f5', MerahMuda:'#fce4ec', Hitam:'#e9ecef',
    };
    const LFG: Record<string,string> = {
      Hijau:'#1a5c2a', Merah:'#7b1c1c', Putih:'#7d5a00',
      Ungu:'#4a1f6e', MerahMuda:'#880e4f', Hitam:'#343a40',
    };
    const LDOT: Record<string,string> = {
      Hijau:'#28a745', Merah:'#dc3545', Putih:'#d4a017',
      Ungu:'#6f42c1', MerahMuda:'#e91e63', Hitam:'#6c757d',
    };

    const weeksMap = getWeeksMap();
    const filteredWeeks = weekKey
      ? new Map([[weekKey, weeksMap.get(weekKey) || []]])
      : weeksMap;

    const TH = 'padding:6px 12px;font-size:10px;font-weight:700;color:#6b7280;letter-spacing:0.06em;border-bottom:1px solid #e5e7eb;';
    const TD = 'border-bottom:1px solid #f0f0f0;vertical-align:middle;padding:9px 12px;';

    let rows = '';
    for (const [monISO, wkEvs] of filteredWeeks) {
      rows += `<tr>
        <td colspan="5" style="background:#f3f4f6;font-weight:700;font-size:11px;padding:8px 14px;color:#374151;border-top:2px solid #e5e7eb;border-bottom:1px solid #e5e7eb;letter-spacing:0.07em;">
          ${weekLabel(monISO)}
        </td>
      </tr>
      <tr style="background:#f9fafb;">
        <th style="${TH}width:110px;">TANGGAL</th>
        <th style="${TH}">WARNA &amp; PERAYAAN</th>
        <th style="${TH}width:72px;text-align:center;">PIC</th>
        <th style="${TH}">PETUGAS</th>
        <th style="${TH}">LINGKUNGAN</th>
      </tr>`;

      for (const ev of wkEvs) {
        const d     = new Date(ev.tanggal_tugas + 'T00:00:00');
        const hari  = HARI[d.getDay()];
        const tgl   = String(d.getDate()).padStart(2, '0');
        const mon2  = MONTHS_ID[d.getMonth()];
        const warna = ev.warna_liturgi || getLiturgicalSeasonColor(ev.tanggal_tugas);
        const bg    = LBG[warna] || '#fff';
        const fg    = LFG[warna] || '#111';
        const dot   = LDOT[warna] || '#999';
        const asgns = ev.assignments || [];
        const pic   = (ev.event_pics || []).find((p: any) => p.slot === 1);
        const rs    = Math.max(asgns.length, 1);

        const dateTD = `<td rowspan="${rs}" style="background:${bg};color:${fg};font-weight:700;${TD}text-align:center;white-space:nowrap;min-width:100px;">
          <div style="font-size:24px;line-height:1;">${tgl}</div>
          <div style="font-size:10px;margin-top:3px;letter-spacing:0.05em;">${hari.toUpperCase()}</div>
          <div style="font-size:9px;color:${fg}99;margin-top:1px;">${mon2}</div>
        </td>`;

        const warnaTD = `<td rowspan="${rs}" style="${TD}">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <span style="width:9px;height:9px;border-radius:50%;background:${dot};flex-shrink:0;display:inline-block;"></span>
            <span style="font-size:10px;font-weight:700;color:${fg};">${warna}</span>
          </div>
          <div style="font-size:11px;color:#374151;line-height:1.45;">${ev.perayaan || '—'}</div>
        </td>`;

        const picTD = `<td rowspan="${rs}" style="${TD}font-size:11px;font-weight:600;color:#1a56db;text-align:center;">
          ${pic ? pic.nama : '<span style="color:#9ca3af;font-style:italic;font-weight:400;">—</span>'}
        </td>`;

        if (!asgns.length) {
          rows += `<tr>${dateTD}${warnaTD}${picTD}
            <td colspan="2" style="${TD}font-style:italic;color:#9ca3af;font-size:11px;">(Kosong)</td>
          </tr>`;
        } else {
          asgns.forEach((a: any, i: number) => {
            rows += '<tr>';
            if (i === 0) rows += dateTD + warnaTD + picTD;
            rows += `<td style="${TD}font-size:12px;font-weight:600;color:#111827;">${a.users?.nama_panggilan || '—'}</td>`;
            rows += `<td style="${TD}font-size:11px;color:#6b7280;">${a.users?.lingkungan || '—'}</td>`;
            rows += '</tr>';
          });
        }
      }
      rows += `<tr><td colspan="5" style="height:10px;border:none;"></td></tr>`;
    }

    const subtitle = weekKey
      ? `${weekLabel(weekKey)} · ${MONTHS[month-1]} ${year}`
      : `${MONTHS[month-1]} ${year}`;

    const html = `
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;background:#fff;width:700px;border-radius:12px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.12);">
        <div style="background:#7b1c1c;color:#fff;padding:18px 24px;text-align:center;">
          <div style="font-size:17px;font-weight:900;letter-spacing:0.09em;">JADWAL MISA HARIAN</div>
          <div style="font-size:13px;margin-top:4px;font-weight:600;color:#fca5a5;">${subtitle.toUpperCase()}</div>
          <div style="font-size:10px;color:#fca5a5aa;margin-top:2px;">Paroki Kristus Raja Solo Baru</div>
        </div>
        <table style="width:100%;border-collapse:collapse;">${rows}</table>
        <div style="background:#f9fafb;padding:8px 20px;text-align:center;font-size:9px;color:#9ca3af;border-top:1px solid #e5e7eb;letter-spacing:0.04em;">
          SIGMA · Sistem Informasi Misdinar Paroki Kristus Raja Solo Baru
        </div>
      </div>`;

    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'position:fixed;top:-9999px;left:-9999px;z-index:-1;';
    wrapper.innerHTML = html;
    document.body.appendChild(wrapper);
    try {
      const el = wrapper.firstElementChild as HTMLElement;
      const png = await toPng(el, { pixelRatio: 2, backgroundColor: '#ffffff' });
      const a = document.createElement('a');
      a.href = png;
      a.download = `jadwal-harian-${weekKey ? `minggu-${weekKey}` : `${MONTHS[month-1].toLowerCase()}-${year}`}.png`;
      a.click();
      toast.success('PNG berhasil diunduh!');
    } catch (e: any) {
      toast.error('Gagal export PNG: ' + e.message);
    } finally {
      document.body.removeChild(wrapper);
      setExportingPng(false);
    }
  }

  const draftCount = events.filter(e => e.is_draft).length;
  const pubCount   = events.filter(e => !e.is_draft).length;

  const optinStats = {
    bisa:      optinList.filter((u: any) => u.optin?.status === 'Bisa').length,
    tidakBisa: optinList.filter((u: any) => u.optin?.status === 'Tidak_Bisa').length,
    pasLibur:  optinList.filter((u: any) => u.optin?.status === 'Pas_Libur').length,
    belumIsi:  optinList.filter((u: any) => !u.optin).length,
    tarakanita:optinList.filter((u: any) => u.is_tarakanita).length,
  };

  const filteredOptin = optinList.filter((u: any) =>
    !searchOptin ||
    u.nama_panggilan?.toLowerCase().includes(searchOptin.toLowerCase()) ||
    u.nickname?.toLowerCase().includes(searchOptin.toLowerCase()) ||
    u.lingkungan?.toLowerCase().includes(searchOptin.toLowerCase())
  );
  const pgOptin = usePagination(filteredOptin, 20);

  const progressPct = progress
    ? Math.min(100, Math.round((progress.current / Math.max(1, progress.total)) * 100))
    : 0;

  return (
    <>
    {/* Progress overlay — shown during generate / fix-liturgi */}
    {progress && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
        <div className="bg-white rounded-2xl shadow-2xl p-6 w-full max-w-sm mx-4">
          <p className="font-semibold text-gray-800 text-sm mb-0.5">{progress.label}</p>
          <p className="text-xs text-gray-400 mb-3">
            {progress.current} / {progress.total} selesai
          </p>
          <div className="w-full bg-gray-100 rounded-full h-3 overflow-hidden">
            <div
              className="bg-brand-600 h-3 rounded-full transition-[width] duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <p className="text-right text-xs text-gray-500 mt-1.5 font-medium">{progressPct}%</p>
        </div>
      </div>
    )}
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="page-title">Misa Harian</h1>
          <p className="page-subtitle">Senin–Jumat · Opt-in · Generate Manual</p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          <button onClick={() => { if(month===1){setMonth(12);setYear(y=>y-1);}else setMonth(m=>m-1); }} className="btn-ghost p-2"><ChevronLeft size={18}/></button>
          <span className="font-semibold text-gray-700 w-36 text-center">{MONTHS[month-1]} {year}</span>
          <button onClick={() => { if(month===12){setMonth(1);setYear(y=>y+1);}else setMonth(m=>m+1); }} className="btn-ghost p-2"><ChevronRight size={18}/></button>
          {isPengurus && (
            <>
              <button onClick={loadEvents} className="btn-ghost p-2" title="Refresh"><RefreshCw size={16}/></button>
              <button onClick={generateHarian} disabled={generating} className="btn-primary gap-2">
                <Zap size={16}/> {generating ? 'Generating...' : 'Generate Harian'}
              </button>
              {events.length > 0 && (
                <button onClick={fixLiturgi} className="btn-outline gap-2" title="Recalculate warna liturgi & perayaan">
                  <RefreshCw size={15}/> Fix Liturgi
                </button>
              )}
              {events.length > 0 && (
                <button onClick={deleteAllHarian} className="btn-danger gap-2">
                  <X size={15}/> Hapus Semua
                </button>
              )}
              {draftCount > 0 && (
                <button onClick={publishAllHarian} className="btn-outline gap-2">
                  <Globe size={16}/> Publish ({draftCount})
                </button>
              )}
              {events.length > 0 && (
                <div className="flex gap-1">
                  <button onClick={exportPNG} disabled={exportingPng} className="btn-outline gap-1 text-xs px-3">
                    {exportingPng ? <div className="w-3 h-3 border-2 border-gray-400 border-t-transparent rounded-full animate-spin"/> : <Download size={14}/>} PNG
                  </button>
                  <button onClick={exportExcel} className="btn-outline gap-1 text-xs px-3"><Download size={14}/> Excel</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 bg-gray-100 dark:bg-slate-800 rounded-xl p-1 w-fit flex-wrap">
        {[
          { key: 'jadwal', label: '📅 Jadwal' },
          { key: 'optin',  label: `👥 Opt-in ${MONTHS[nextMonth-1]}` +
            (optinStats.belumIsi > 0 ? ` (${optinStats.belumIsi} belum)` : '') },
          { key: 'ketersediaan', label: '📋 Ketersediaan PIC (Solo)' },
        ].map(t => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${tab===t.key?'bg-white dark:bg-slate-900 text-brand-800 dark:text-amber-400 shadow-sm':'text-gray-500 dark:text-slate-400'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ─── TAB JADWAL ─── */}
      {tab === 'jadwal' && (
        <>
          {events.length > 0 && (
            <div className="flex gap-3 flex-wrap">
              {draftCount > 0 && <div className="badge-yellow flex items-center gap-1.5 px-3 py-1.5"><FileEdit size={13}/>{draftCount} draft</div>}
              {pubCount > 0  && <div className="badge-green flex items-center gap-1.5 px-3 py-1.5"><Globe size={13}/>{pubCount} published</div>}
            </div>
          )}
          {canOptInAsPetugas && isOptinWindow && <section className="card space-y-2">
            <label><input type="checkbox" checked={transport} onChange={e=>setTransport(e.target.checked)}/> Transport sudah pasti untuk tanggal yang saya pilih</label>
            <p className="text-sm">Pilih tanggal yang tidak bisa, lalu simpan dengan tombol Bisa. Pas Libur menunggu verifikasi kalender. Konfirmasi ulang dengan PIC sehari sebelumnya.</p>
            <div className="flex flex-wrap gap-1">{Array.from({length:Number(end.slice(-2))},(_,i)=>{
              const day=start.slice(0,8)+String(i+1).padStart(2,'0');
              return <button key={day} aria-pressed={excluded.includes(day)} className={excluded.includes(day)?'btn-primary':'btn-outline'} onClick={()=>setExcluded(old=>old.includes(day)?old.filter(x=>x!==day):[...old,day])}>{i+1}</button>;
            })}</div>
          </section>}
          {canOptInAsPetugas && isOptinWindow && (
            <div className="bg-blue-50 dark:bg-slate-800 border border-blue-200 dark:border-slate-700 rounded-xl p-4 flex items-center gap-3 flex-wrap">
              <Bell size={18} className="text-blue-600 dark:text-blue-400 flex-shrink-0"/>
              <div className="flex-1">
                <p className="text-sm font-semibold text-blue-800 dark:text-blue-200">Isi Opt-in {MONTHS[nextMonth-1]} {nextYear}</p>
                <p className="text-xs text-blue-600 dark:text-blue-300">
                  Status: {myOptin ? <strong>{OPTIN_LABELS[myOptin.status]?.label}</strong> : <strong className="text-red-500">Belum diisi</strong>}
                </p>
              </div>
              <div className="flex gap-2">
                {['Bisa','Tidak_Bisa','Pas_Libur'].map(s => (
                  <button key={s} onClick={() => saveOptin(s)}
                    className={`btn-sm ${myOptin?.status===s ? 'btn-primary' : 'btn-outline'}`}>
                    {OPTIN_LABELS[s]?.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="card overflow-hidden p-0" ref={tableRef}>
            <div className="px-4 py-3 bg-brand-800 text-white">
              <p className="font-bold text-center text-lg tracking-wide">JADWAL MISA HARIAN — {MONTHS[month-1].toUpperCase()} {year}</p>
            </div>
            <div className="overflow-x-auto">
              {loading ? (
                <div className="p-8 text-center text-gray-400 dark:text-slate-400">Memuat...</div>
              ) : events.length === 0 ? (
                <div className="p-10 text-center">
                  <CalendarDays size={40} className="mx-auto text-gray-300 dark:text-slate-600 mb-3"/>
                  <p className="text-gray-500 dark:text-slate-300 font-medium">Belum ada jadwal Misa Harian {MONTHS[month-1]} {year}</p>
                  {isPengurus && (
                    <button onClick={generateHarian} disabled={generating} className="btn-primary mt-4 gap-2">
                      <Zap size={16}/> Generate Sekarang
                    </button>
                  )}
                </div>
              ) : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Tgl</th><th>Hari</th><th>Warna</th>
                      <th>Perayaan</th><th>PIC</th><th>Petugas</th><th>Lingkungan</th><th>Status</th>
                      {isPengurus && <th>Aksi</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {events.map(ev => {
                      // Use DB warna_liturgi (set correctly by generate/fixLiturgi via GCatholic).
                      // Fall back to season color for legacy events created before this fix.
                      const lc    = getLiturgyClass(ev.warna_liturgi || getLiturgicalSeasonColor(ev.tanggal_tugas));
                      const asgns = ev.assignments || [];
                      const d     = new Date(ev.tanggal_tugas + 'T00:00:00');
                      const rs    = Math.max(asgns.length, 1);
                      const romoInfo = parseRomoFromNote(ev.draft_note);
                      const statusBadge = ev.is_draft
                        ? <span className="badge-yellow text-xs">Draft</span>
                        : <span className="badge-green text-xs">Published</span>;
                      const actionCell = isPengurus && (
                        <td rowSpan={rs} className="whitespace-nowrap">
                          <div className="flex flex-col gap-1">
                            <button
                              onClick={() => openEdit(ev)}
                              className="btn-ghost btn-sm gap-1 text-xs py-1"
                              title="Edit">
                              <Edit2 size={12}/> Edit
                            </button>
                            <button
                              onClick={() => togglePublish(ev)}
                              className={`btn-sm gap-1 text-xs py-1 ${ev.is_draft ? 'btn-outline' : 'btn-ghost text-gray-400'}`}
                              title={ev.is_draft ? 'Publish' : 'Kembalikan ke Draft'}>
                              {ev.is_draft ? <><Globe size={12}/> Publish</> : <><FileEdit size={12}/> Draft</>}
                            </button>
                          </div>
                        </td>
                      );

                      const pic = (ev.event_pics || []).find((p: any) => p.slot === 1);
                      const picCell = (
                        <td rowSpan={rs} className="text-xs">
                          {pic ? (
                            pic.hp
                              ? <a href={`https://wa.me/${pic.hp.replace(/\D/g,'')}`} target="_blank" rel="noreferrer"
                                  className="text-emerald-700 dark:text-emerald-300 font-bold hover:underline">{pic.nama}</a>
                              : <span className={`font-bold ${lc.text}`}>{pic.nama}</span>
                          ) : <span className="text-gray-400 dark:text-slate-500 italic">—</span>}
                        </td>
                      );

                      const perayaanCell = (
                        <td rowSpan={rs} className="text-xs">
                          <div className="space-y-1">
                            <div className={`font-semibold ${lc.text}`}>{ev.perayaan || '—'}</div>
                            {romoInfo.nama && (
                              <div className="inline-flex items-center gap-1.5 bg-amber-100/90 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700/60 rounded-full px-2 py-0.5 text-[10px] font-bold shadow-2xs">
                                {romoInfo.foto ? (
                                  <img src={romoInfo.foto} alt="Romo" className="w-3.5 h-3.5 rounded-full object-cover shrink-0" />
                                ) : (
                                  <span>✝️</span>
                                )}
                                <span>{romoInfo.nama}</span>
                              </div>
                            )}
                          </div>
                        </td>
                      );

                      if (!asgns.length) return (
                        <tr key={ev.id} className={lc.bg}>
                          <td className={`font-bold ${lc.text}`}>{formatDate(ev.tanggal_tugas,'dd')}</td>
                          <td className={`text-xs ${lc.text}`}>{HARI[d.getDay()]}</td>
                          <td className={`text-xs ${lc.text}`}><div className="flex items-center gap-1"><div className={`w-3 h-3 rounded-full ${lc.dot}`}/><span className="text-xs">{ev.warna_liturgi}</span></div></td>
                          {perayaanCell}
                          {picCell}
                          <td className="text-orange-400 text-xs italic">Kosong</td>
                          <td className={`text-xs ${lc.text}`}>—</td>
                          <td>{statusBadge}</td>
                          {actionCell}
                        </tr>
                      );
                      return asgns.map((a: any, i: any) => (
                        <tr key={`${ev.id}-${i}`} className={lc.bg}>
                          {i===0 && <>
                            <td rowSpan={rs} className={`font-bold ${lc.text}`}>{formatDate(ev.tanggal_tugas,'dd')}</td>
                            <td rowSpan={rs} className={`text-xs ${lc.text}`}>{HARI[d.getDay()]}</td>
                            <td rowSpan={rs} className={`text-xs ${lc.text}`}><div className="flex items-center gap-1"><div className={`w-3 h-3 rounded-full ${lc.dot}`}/><span className="text-xs">{ev.warna_liturgi}</span></div></td>
                            {perayaanCell}
                            {picCell}
                          </>}
                          <td className="py-2">
                            <div className="flex items-center gap-2">
                              {a.users?.foto_url ? (
                                <img src={a.users.foto_url} alt={a.users.nama_panggilan || 'Petugas'} className="w-6 h-6 rounded-full object-cover border border-white dark:border-slate-700 shadow-xs shrink-0" />
                              ) : (
                                <div className="w-6 h-6 rounded-full bg-brand-800 text-white font-bold text-[10px] flex items-center justify-center shrink-0">
                                  {(a.users?.nama_panggilan || '?').slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <span className={`font-semibold text-sm ${lc.text}`}>{a.users?.nama_panggilan || '—'}</span>
                            </div>
                          </td>
                          <td className={`text-xs ${lc.text} opacity-85`}>{a.users?.lingkungan||'—'}</td>
                          {i===0 && <td rowSpan={rs}>{statusBadge}</td>}
                          {i===0 && actionCell}
                        </tr>
                      ));
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </>
      )}

      {/* ─── TAB KETERSEDIAAN PIC (CHECKLIST) ─── */}
      {tab === 'ketersediaan' && (
        <div className="space-y-5">
          <div className="bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent border border-amber-500/20 rounded-2xl p-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0">
                <CheckCircle size={20} />
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-gray-900 dark:text-white text-base">Checklist Ketersediaan PIC Mingguan</h3>
                <p className="text-xs text-gray-600 dark:text-slate-300 mt-1 leading-relaxed">
                  Fitur ini memudahkan anggota (khususnya yang bersekolah/kuliah di Solo atau luar kota) untuk menandai pekan mana saja yang bisa bertugas sebagai PIC Misa Harian / Mingguan di bulan <strong>{MONTHS[month-1]} {year}</strong>.
                </p>
              </div>
            </div>
          </div>

          {/* Quick self-check card for logged-in user */}
          {profile && (
            <div className="card border border-brand-800/20 bg-brand-50/40 dark:bg-slate-800/60 p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h4 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                    <span>{profile.nama_panggilan}</span>
                    <span className="text-xs font-normal text-gray-500 dark:text-slate-400">({profile.lingkungan})</span>
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-slate-400">Atur ketersediaan Anda per pekan di bulan ini:</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map(wk => {
                  const currentSt = (picWeeklyAvail[profile.id] || {})[wk] || 'Bisa';
                  return (
                    <div key={wk} className="p-2 bg-white dark:bg-slate-900 rounded-xl border border-gray-200 dark:border-slate-700 flex flex-col gap-1.5">
                      <span className="text-xs font-bold text-gray-700 dark:text-slate-200">Pekan {wk}</span>
                      <select
                        value={currentSt}
                        onChange={e => savePicAvailability(profile.id, wk, e.target.value)}
                        className={`text-xs font-semibold rounded-lg px-2 py-1 border transition-colors ${
                          currentSt === 'Bisa' ? 'bg-green-50 text-green-800 border-green-300' :
                          currentSt === 'Solo' ? 'bg-red-50 text-red-800 border-red-300' :
                          currentSt === 'Weekend' ? 'bg-amber-50 text-amber-800 border-amber-300' :
                          'bg-gray-50 text-gray-700 border-gray-300'
                        }`}
                      >
                        <option value="Bisa">🟢 Bisa PIC</option>
                        <option value="Weekend">🟡 Weekend Only</option>
                        <option value="Solo">🔴 Di Solo (Off)</option>
                        <option value="Libur">🏖️ Libur</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Matrix table of all PIC officers */}
          <div className="card overflow-hidden p-0">
            <div className="p-4 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between flex-wrap gap-3">
              <div>
                <h4 className="font-bold text-gray-900 dark:text-white text-sm">Matriks Ketersediaan PIC ({MONTHS[month-1]} {year})</h4>
                <p className="text-xs text-gray-400">Daftar PIC & Pengurus beserta status pekan yang bisa bertugas</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500 dark:text-slate-400">Filter Pekan:</span>
                <select
                  value={availWeekFilter}
                  onChange={e => setAvailWeekFilter(Number(e.target.value))}
                  className="input text-xs py-1"
                >
                  <option value={0}>Semua Pekan</option>
                  {[1, 2, 3, 4, 5].map(w => (
                    <option key={w} value={w}>Hanya yang Bisa Pekan {w}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Nama PIC</th>
                    <th>Lingkungan</th>
                    <th>Pekan 1</th>
                    <th>Pekan 2</th>
                    <th>Pekan 3</th>
                    <th>Pekan 4</th>
                    <th>Pekan 5</th>
                  </tr>
                </thead>
                <tbody>
                  {(optinList.length ? optinList : allUsers).filter(u => {
                    if (!availWeekFilter) return true;
                    const st = (picWeeklyAvail[u.id] || {})[availWeekFilter] || 'Bisa';
                    return st === 'Bisa' || st === 'Weekend';
                  }).map(u => (
                    <tr key={u.id}>
                      <td className="font-semibold text-sm text-gray-900 dark:text-slate-100 flex items-center gap-2">
                        {u.foto_url ? (
                          <img src={u.foto_url} alt={u.nama_panggilan} className="w-6 h-6 rounded-full object-cover shrink-0" />
                        ) : (
                          <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-slate-700 text-brand-800 dark:text-amber-400 font-bold text-[10px] flex items-center justify-center shrink-0">
                            {(u.nama_panggilan || '?').slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <span>{u.nama_panggilan}</span>
                      </td>
                      <td className="text-xs text-gray-500 dark:text-slate-400">{u.lingkungan || '—'}</td>
                      {[1, 2, 3, 4, 5].map(wk => {
                        const st = (picWeeklyAvail[u.id] || {})[wk] || 'Bisa';
                        return (
                          <td key={wk} className="text-xs">
                            {isPengurus ? (
                              <select
                                value={st}
                                onChange={e => savePicAvailability(u.id, wk, e.target.value)}
                                className={`text-[11px] font-medium rounded px-1.5 py-0.5 border ${
                                  st === 'Bisa' ? 'bg-green-50 text-green-800 border-green-200' :
                                  st === 'Solo' ? 'bg-red-50 text-red-800 border-red-200' :
                                  st === 'Weekend' ? 'bg-amber-50 text-amber-800 border-amber-200' :
                                  'bg-gray-50 text-gray-700 border-gray-200'
                                }`}
                              >
                                <option value="Bisa">🟢 Bisa</option>
                                <option value="Weekend">🟡 Weekend</option>
                                <option value="Solo">🔴 Solo</option>
                                <option value="Libur">🏖️ Libur</option>
                              </select>
                            ) : (
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                st === 'Bisa' ? 'bg-green-100 text-green-800' :
                                st === 'Solo' ? 'bg-red-100 text-red-800' :
                                st === 'Weekend' ? 'bg-amber-100 text-amber-800' :
                                'bg-gray-100 text-gray-700'
                              }`}>
                                {st === 'Bisa' ? '🟢 Bisa' : st === 'Solo' ? '🔴 Solo' : st === 'Weekend' ? '🟡 Weekend' : '🏖️ Libur'}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ─── PNG Export Modal ─── */}
      {pngModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <h3 className="font-bold text-gray-900 mb-1">Export PNG</h3>
            <p className="text-sm text-gray-500 mb-4">Pilih rentang jadwal yang ingin diexport:</p>
            <div className="space-y-2">
              <button
                onClick={() => doExportPNG(null)}
                className="btn-primary w-full gap-2"
              >
                <Download size={16}/> Sebulan Penuh — {MONTHS[month-1]} {year}
              </button>
              <div className="relative my-3">
                <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-gray-200"/></div>
                <div className="relative text-center"><span className="bg-white px-2 text-xs text-gray-400">atau pilih per minggu</span></div>
              </div>
              {Array.from(getWeeksMap().entries()).map(([monISO, wkEvs]) => (
                <button
                  key={monISO}
                  onClick={() => doExportPNG(monISO)}
                  className="btn-outline w-full text-sm flex items-center gap-2"
                >
                  <CalendarDays size={14} className="flex-shrink-0"/>
                  <span className="flex-1 text-left">{weekLabel(monISO)}</span>
                  <span className="text-xs text-gray-400 flex-shrink-0">{wkEvs.length} hari</span>
                </button>
              ))}
            </div>
            <button onClick={() => setPngModal(false)} className="btn-ghost w-full mt-3 text-sm text-gray-500">
              Batal
            </button>
          </div>
        </div>
      )}

      {/* Exporting overlay */}
      {exportingPng && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl p-6 flex items-center gap-3">
            <div className="w-5 h-5 border-2 border-brand-600 border-t-transparent rounded-full animate-spin"/>
            <span className="text-sm font-medium text-gray-700">Membuat PNG...</span>
          </div>
        </div>
      )}

      {/* ─── Edit Modal ─── */}
      {editModal && (
        <div className="modal-overlay">
          <div className="modal-card w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-slate-800">
              <div>
                <h3 className="font-bold text-gray-900 dark:text-white">Edit Misa Harian</h3>
                <p className="text-xs text-gray-400 dark:text-slate-400 mt-0.5">{formatDate(editModal.ev.tanggal_tugas, 'EEEE, dd MMMM yyyy')}</p>
              </div>
              <button onClick={() => setEditModal(null)} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 text-gray-400 dark:text-slate-400"><X size={18}/></button>
            </div>
            <div className="p-5 space-y-4">
              {/* Perayaan */}
              <div>
                <label className="label">Nama Perayaan</label>
                <input
                  className="input"
                  value={editFields.perayaan}
                  onChange={e => setEditFields(f => ({ ...f, perayaan: e.target.value }))}
                  placeholder="cth. Senin Pekan Prapaskah II"
                />
              </div>
              {/* Warna Liturgi */}
              <div>
                <label className="label">Warna Liturgi</label>
                <div className="grid grid-cols-3 gap-2">
                  {WARNA_OPTIONS.map(w => {
                    const cls = LITURGY_COLORS[w];
                    return (
                      <button
                        key={w}
                        onClick={() => setEditFields(f => ({ ...f, warna_liturgi: w }))}
                        className={`flex items-center gap-2 px-3 py-2 rounded-lg border-2 text-sm transition-all ${
                          editFields.warna_liturgi === w
                            ? 'border-brand-800 dark:border-amber-400 bg-brand-50 dark:bg-amber-950/40 text-brand-900 dark:text-amber-300 font-semibold'
                            : 'border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 hover:border-gray-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className={`w-3 h-3 rounded-full flex-shrink-0 ${cls?.dot}`}/>
                        <span>{cls?.label || w}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {/* Romo Selebran */}
              <div className="p-3 bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <label className="label text-amber-900 dark:text-amber-300 font-bold flex items-center gap-1.5">
                    <span>✝️ Romo Selebran</span>
                  </label>
                  <span className="text-[10px] text-amber-800 dark:text-amber-300 font-medium">✨ Auto-Convert Link Google Drive</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    className="input text-xs"
                    value={editFields.romo_nama}
                    onChange={e => setEditFields(f => ({ ...f, romo_nama: e.target.value }))}
                    placeholder="Nama Romo (cth: Romo Yohanes, Pr)"
                  />
                  <input
                    className="input text-xs"
                    value={editFields.romo_foto_url}
                    onChange={e => {
                      const val = e.target.value;
                      const converted = convertGoogleDriveUrl(val);
                      setEditFields(f => ({ ...f, romo_foto_url: converted }));
                    }}
                    placeholder="Link Foto (Google Drive / Web)"
                  />
                </div>
                <p className="text-[10px] text-amber-800/80 dark:text-amber-300/80">
                  💡 <strong>Cara Pakai Google Drive:</strong> Upload foto ke Drive → Klik Bagikan (*Share*) → Ubah akses ke <u>"Siapa saja yang memiliki link"</u> → Co-Pas (*Paste*) link di sini.
                </p>
                {editFields.romo_nama && (
                  <div className="flex items-center gap-2 pt-1 border-t border-amber-200/50 dark:border-amber-900/40">
                    {editFields.romo_foto_url ? (
                      <img src={editFields.romo_foto_url} alt="Preview Romo" className="w-7 h-7 rounded-full object-cover border border-amber-300 shadow-xs" />
                    ) : (
                      <div className="w-7 h-7 rounded-full bg-amber-200 text-amber-900 text-xs font-bold flex items-center justify-center">✝️</div>
                    )}
                    <span className="text-xs font-semibold text-amber-950 dark:text-amber-200">{editFields.romo_nama}</span>
                  </div>
                )}
              </div>

              {/* Petugas */}
              <div>
                <label className="label">Petugas ({editModal.assignments.length})</label>
                <div className="space-y-1.5 mb-3">
                  {editModal.assignments.length === 0 && (
                    <p className="text-sm text-gray-400 dark:text-slate-500 italic">Belum ada petugas</p>
                  )}
                  {editModal.assignments.map((a: any) => (
                    <div key={a.user_id} className="flex items-center justify-between bg-gray-50 dark:bg-slate-800/80 rounded-lg px-3 py-2">
                      <div className="flex items-center gap-2">
                        {a.users?.foto_url ? (
                          <img src={a.users.foto_url} alt={a.users.nama_panggilan || 'Petugas'} className="w-6 h-6 rounded-full object-cover border border-gray-200 dark:border-slate-700 shrink-0" />
                        ) : (
                          <div className="w-6 h-6 rounded-full bg-brand-100 dark:bg-slate-700 text-brand-800 dark:text-amber-400 font-bold text-[10px] flex items-center justify-center shrink-0">
                            {(a.users?.nama_panggilan || '?').slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <span className="text-sm font-medium text-gray-900 dark:text-slate-100">{a.users?.nama_panggilan || a.user_id}</span>
                          {a.users?.lingkungan && <span className="text-xs text-gray-400 dark:text-slate-400 ml-2">· {a.users.lingkungan}</span>}
                        </div>
                      </div>
                      <button onClick={() => removeAssignment(a.user_id)} className="p-1 text-red-400 hover:text-red-600 rounded">
                        <X size={14}/>
                      </button>
                    </div>
                  ))}
                </div>
                {/* Add user */}
                <div className="flex gap-2">
                  <select
                    className="input flex-1 text-sm"
                    value={addUserId}
                    onChange={e => setAddUserId(e.target.value)}
                  >
                    <option value="">Tambah petugas...</option>
                    {allUsers
                      .filter(u => !editModal.assignments.some((a: any) => a.user_id === u.id))
                      .map(u => (
                        <option key={u.id} value={u.id}>{u.nama_panggilan} — {u.lingkungan}</option>
                      ))
                    }
                  </select>
                  <button onClick={addAssignment} disabled={!addUserId} className="btn-primary btn-sm px-4">
                    Tambah
                  </button>
                </div>
              </div>
              {/* PIC Pengurus */}
              <div>
                <label className="label">PIC Pengurus</label>
                {editModal.pic ? (
                  <div className="flex items-center justify-between bg-blue-50 dark:bg-blue-950/50 rounded-lg px-3 py-2 mb-2">
                    <div>
                      <span className="text-sm font-medium text-blue-800 dark:text-blue-300">{editModal.pic.nama}</span>
                      {editModal.pic.hp && <span className="text-xs text-blue-500 dark:text-blue-400 ml-2">· {editModal.pic.hp}</span>}
                    </div>
                    <button onClick={removePIC} className="p-1 text-red-400 hover:text-red-600 rounded">
                      <X size={14}/>
                    </button>
                  </div>
                ) : (
                  <p className="text-sm text-gray-400 dark:text-slate-500 italic mb-2">Belum ada PIC</p>
                )}
                <div className="flex gap-2">
                  <select
                    className="input flex-1 text-sm"
                    value={editPicId}
                    onChange={e => setEditPicId(e.target.value)}
                  >
                    <option value="">{editModal.pic ? 'Ganti PIC...' : 'Set PIC...'}</option>
                    {picUsers.map((u: any) => (
                      <option key={u.id} value={u.id}>{u.nama_panggilan}</option>
                    ))}
                  </select>
                  <button onClick={savePIC} disabled={!editPicId} className="btn-primary btn-sm px-4">
                    Set
                  </button>
                </div>
              </div>
            </div>
            <div className="flex gap-3 px-5 pb-5">
              <button onClick={() => setEditModal(null)} className="btn-outline flex-1">Batal</button>
              <button onClick={saveEdit} disabled={savingEdit} className="btn-primary flex-1">
                {savingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── TAB OPT-IN ─── */}
      {tab === 'optin' && (
        <div className="space-y-4">
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-amber-800">
                Rekap Opt-in Misa Harian — {MONTHS[nextMonth-1]} {nextYear}
              </p>
              <p className="text-xs text-amber-700 mt-1">
                {isOptinWindow ? '🟢 Window opt-in SEDANG BUKA (tgl 10–20).' : '🔴 Window opt-in sedang tutup.'}
                {isPengurus && ' Admin/Penjadwalan dapat mengubah status secara manual.'}
              </p>
            </div>
            <button onClick={loadOptinList} className="btn-ghost p-1.5 flex-shrink-0"><RefreshCw size={14}/></button>
          </div>

          {/* Summary cards */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
            {[
              { label: 'Total Aktif',  value: optinList.length,        color: 'bg-gray-50',   text: 'text-gray-700' },
              { label: 'Bisa',         value: optinStats.bisa,         color: 'bg-green-50',  text: 'text-green-700' },
              { label: 'Tidak Bisa',   value: optinStats.tidakBisa,    color: 'bg-red-50',    text: 'text-red-700' },
              { label: 'Pas Libur',    value: optinStats.pasLibur,     color: 'bg-yellow-50', text: 'text-yellow-700' },
              { label: 'Belum Isi',    value: optinStats.belumIsi,     color: 'bg-orange-50', text: 'text-orange-700' },
              { label: 'Tarakanita',   value: optinStats.tarakanita,   color: 'bg-blue-50',   text: 'text-blue-700' },
            ].map(s => (
              <div key={s.label} className={`card ${s.color} border-0 text-center p-3`}>
                <div className={`text-2xl font-black ${s.text}`}>{s.value}</div>
                <div className="text-xs text-gray-500 mt-0.5">{s.label}</div>
              </div>
            ))}
          </div>

          {canOptInAsPetugas && isOptinWindow && <section className="card space-y-2">
            <label><input type="checkbox" checked={transport} onChange={e=>setTransport(e.target.checked)}/> Transport sudah pasti untuk tanggal yang saya pilih</label>
            <p className="text-sm">Pilih tanggal yang tidak bisa, lalu simpan dengan tombol Bisa. Pas Libur menunggu verifikasi kalender. Konfirmasi ulang dengan PIC sehari sebelumnya.</p>
            <div className="flex flex-wrap gap-1">{Array.from({length:Number(end.slice(-2))},(_,i)=>{
              const day=start.slice(0,8)+String(i+1).padStart(2,'0');
              return <button key={day} aria-pressed={excluded.includes(day)} className={excluded.includes(day)?'btn-primary':'btn-outline'} onClick={()=>setExcluded(old=>old.includes(day)?old.filter(x=>x!==day):[...old,day])}>{i+1}</button>;
            })}</div>
          </section>}
          {canOptInAsPetugas && isOptinWindow && (
            <div className="card">
              <h3 className="font-semibold text-gray-700 mb-3">Status Opt-in Kamu — {MONTHS[nextMonth-1]} {nextYear}</h3>
              <div className="flex gap-3 flex-wrap">
                {['Bisa','Tidak_Bisa','Pas_Libur'].map(s => (
                  <button key={s} onClick={() => saveOptin(s)}
                    className={`flex items-center gap-2 px-4 py-3 rounded-xl border-2 transition-all ${myOptin?.status===s ? 'border-brand-800 bg-brand-50 font-bold' : 'border-gray-200 hover:border-brand-400'}`}>
                    <span>{OPTIN_LABELS[s]?.icon}</span>
                    <span className="text-sm">{OPTIN_LABELS[s]?.label}</span>
                    {myOptin?.status===s && <Check size={14} className="text-brand-800"/>}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Tabel rekap + edit (pengurus) */}
          {isPengurus && (
            <div className="card overflow-hidden p-0">
              <div className="px-4 py-3 border-b border-gray-100">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <h3 className="font-semibold text-gray-700 flex items-center gap-2">
                    <Users size={16} className="text-brand-800"/>
                    Daftar Opt-in Anggota
                    <span className="text-xs text-gray-400 font-normal">— klik status untuk ubah</span>
                  </h3>
                  <div className="flex items-center gap-2">
                    {/* Bulk set untuk yang belum isi */}
                    {optinStats.belumIsi > 0 && (
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-500">{optinStats.belumIsi} belum isi, set ke:</span>
                        {['Tidak_Bisa'].map(s => (
                          <button key={s} onClick={() => bulkSetOptin(s)}
                            className="btn-outline btn-sm text-xs">
                            {OPTIN_LABELS[s]?.label}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="relative">
                      <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400"/>
                      <input className="input pl-8 text-sm w-44" placeholder="Cari nama..."
                        value={searchOptin} onChange={e => setSearchOptin(e.target.value)}/>
                    </div>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                {loadingOpt ? (
                  <div className="p-8 text-center text-gray-400">Memuat...</div>
                ) : (
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Nama</th><th>Lingkungan</th><th>Pendidikan</th>
                        <th>Status Opt-in</th><th>Ubah Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pgOptin.paged.map((u: any) => {
                        const optin = u.optin;
                        const isEditing = editOptinId === u.id;
                        return (
                          <tr key={u.id}>
                            <td>
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-gray-900">{u.nama_panggilan}</span>
                                {u.is_tarakanita && <span className="badge-blue text-[10px]">T</span>}
                              </div>
                              <div className="text-xs text-gray-400">@{u.nickname}</div>
                            </td>
                            <td className="text-sm text-gray-600">{u.lingkungan}</td>
                            <td><span className="badge-gray">{u.pendidikan||'—'}</span></td>
                            <td>
                              {optin ? (
                                <span className={`badge ${OPTIN_LABELS[optin.status]?.color} text-xs`}>
                                  {OPTIN_LABELS[optin.status]?.icon} {OPTIN_LABELS[optin.status]?.label}{optin.status==='Bisa'&&!optin.transport_confirmed?' · transport belum pasti':''}
                                </span>
                              ) : (
                                <span className="text-xs text-orange-500 flex items-center gap-1">
                                  <AlertTriangle size={11}/> Belum isi
                                </span>
                              )}
                            </td>
                            <td>
                              {!isEditing ? (
                                <button onClick={() => setEditOptinId(u.id)}
                                  className="btn-ghost btn-sm gap-1 text-xs">
                                  <Edit2 size={12}/> Ubah
                                </button>
                              ) : (
                                <div className="flex gap-1 items-center flex-wrap">
                                  {['Bisa','Tidak_Bisa','Pas_Libur'].map(s => (
                                    <button key={s}
                                      onClick={() => saveOptinForUser(u.id, s)}
                                      className={`btn-sm text-xs px-2 py-1 rounded-lg border transition-all ${optin?.status===s ? 'bg-brand-800 text-white border-brand-800' : 'border-gray-300 hover:border-brand-800'}`}>
                                      {OPTIN_LABELS[s]?.label}
                                    </button>
                                  ))}
                                  <button onClick={() => setEditOptinId(null)} className="btn-ghost p-1">
                                    <X size={12}/>
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              {!loadingOpt && filteredOptin.length > 0 && (
                <div className="px-4">
                  <Pagination {...pgOptin} onPage={pgOptin.goTo} label="anggota" />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
    </>
  );
}

// ─── Public Schedule ────────────────────────────────────────
const SLOT_INFO_PUB: Record<number, { label: string; jam: string }> = {
  1: { label: 'Sabtu Sore',     jam: '17.30' },
  2: { label: 'Minggu Pagi I',  jam: '06.00' },
  3: { label: 'Minggu Pagi II', jam: '08.00' },
  4: { label: 'Minggu Sore',    jam: '17.30' },
};
const LITURGY_BORDER: Record<string, string> = {
  Hijau:     'border-green-500',
  Merah:     'border-red-600',
  Putih:     'border-amber-400',
  Ungu:      'border-purple-500',
  MerahMuda: 'border-pink-400',
  Hitam:     'border-gray-600',
};

export function PublicSchedulePage({ internal = false }: { internal?: boolean }) {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoad]  = useState(true);

  useEffect(() => {
    // Use SECURITY DEFINER RPC so member names show for unauthenticated (mobile) visitors
    supabase.rpc('get_public_schedule')
      .then(({ data, error }: any) => {
        if (!error && Array.isArray(data)) setEvents(data);
        else if (!error && data) setEvents(data as any[]);
        setLoad(false);
      });
  }, []);

  function renderEventCard(ev: any) {
    const lc           = getLiturgyClass(ev.warna_liturgi);
    const isMK         = ev.tipe_event === 'Misa_Khusus' || !!ev.slot_schedule?.length;
    const nSlots       = massSlots(ev).length;
    const asgn         = ev.assignments || [];
    const pics         = ev.event_pics  || [];
    const borderCls    = LITURGY_BORDER[ev.warna_liturgi] || 'border-green-500';
    const slotSched    = isMK ? (ev.slot_schedule || []) : [];
    const pelatihNicks = (ev.event_pelatih || [])
      .sort((a: any, b: any) => a.urutan - b.urutan)
      .map((p: any) => p.nama).filter(Boolean);
    const sessions = trainingSessions(ev);

    const gridCls = nSlots <= 2 ? 'grid-cols-2'
                  : nSlots === 3 ? 'grid-cols-3'
                  : 'grid-cols-2 sm:grid-cols-4';

    return (
      <div key={ev.id} className={`${internal ? 'card' : 'bg-white rounded-2xl shadow-sm p-5'} border-l-4 ${borderCls}`}>
        {/* Header */}
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <div className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${lc.dot}`}/>
              <h3 className="font-bold text-gray-900 dark:text-white text-base">{ev.perayaan || ev.nama_event}</h3>
            </div>
            <p className="text-sm text-gray-500 dark:text-slate-400 mt-0.5 ml-[18px]">
              {formatDate(ev.tanggal_tugas, 'EEEE, dd MMMM yyyy')}
            </p>
            {sessions.length > 0 && <div className="text-xs text-teal-600 dark:text-teal-400 mt-1 ml-[18px]">
              <p>Latihan{ev.tipe_event === 'Mingguan' ? ' · hadir satu sesi' : ''}</p>
              {sessions.map(session => <p key={session.id}>{formatDate(session.tanggal, 'EEEE, dd MMM')}{session.jam ? ` · ${session.jam} WIB` : ''}{session.lokasi ? ` · ${session.lokasi}` : ''}</p>)}
            </div>}
          </div>
          <LiturgyBadge warna={ev.warna_liturgi} className="flex-shrink-0"/>
        </div>

        {/* Slot columns grid */}
        <div className={`grid gap-3 ${gridCls}`}>
          {Array.from({ length: nSlots }, (_, i) => i + 1).map(slot => {
            const people   = asgn.filter((a: any) => a.slot_number === slot);
            const slotPics = pics.filter((p: any) => p.slot === slot).sort((a: any, b: any) => a.urutan - b.urutan);
            const picNames = slotPics.map((p: any) => p.nama).join(' & ') || null;

            let jamLabel: string;
            let tglLabel: string;
            if (isMK) {
              const sc = slotSched.find((s: { slot: number }) => s.slot === slot);
              jamLabel = `Misa ${slot} · ${sc?.jam || '07.00'}`;
              tglLabel = sc?.tanggal ? formatDate(sc.tanggal, 'EEEE, dd MMM') : '';
            } else {
              const info = SLOT_INFO_PUB[slot];
              jamLabel = info ? `${info.label} · ${info.jam}` : `Misa ${slot}`;
              const effDate = effectiveDate(ev.tanggal_tugas, slot, ev.tipe_event);
              tglLabel = effDate ? formatDate(effDate, 'EEEE, dd MMM') : '';
            }

            return (
              <div key={slot} className="bg-gray-50 dark:bg-slate-800/90 rounded-xl p-3 space-y-2 border border-gray-100 dark:border-slate-700">
                <div className="pb-2 border-b border-gray-200/70 dark:border-slate-700">
                  <p className="text-xs font-bold text-gray-700 dark:text-slate-200">{jamLabel}</p>
                  <p className="text-[10px] text-gray-500 dark:text-slate-400">{tglLabel}</p>
                  {picNames ? (
                    <div className="mt-1">
                      <p className="text-[11px] text-brand-700 dark:text-amber-400 flex items-center gap-1 font-medium">
                        👤 PIC: {picNames}
                      </p>
                    </div>
                  ) : null}
                </div>
                <div className="space-y-0.5">
                  {people.length === 0
                    ? <p className="text-xs text-gray-400 dark:text-slate-500 italic">Belum ada petugas</p>
                    : people.map((a: any, i: number) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <span className="text-[10px] text-gray-400 dark:text-slate-400 w-4 text-right shrink-0 mt-0.5">{i + 1}.</span>
                        <div>
                          <p className="text-xs font-semibold text-gray-900 dark:text-slate-100 leading-none">{a.users?.nama_panggilan || '—'}</p>
                          {a.users?.lingkungan && <p className="text-[10px] text-gray-400 dark:text-slate-400 mt-0.5">· {a.users.lingkungan}</p>}
                        </div>
                      </div>
                    ))
                  }
                </div>
              </div>
            );
          })}
        </div>

        {/* Pelatih piket */}
        {pelatihNicks.length > 0 && (
          <div className="mt-3 pt-3 border-t border-gray-100 flex items-center gap-2 flex-wrap">
            <span className="text-xs text-gray-500 font-semibold">Pelatih Piket:</span>
            {pelatihNicks.map((nick: string) => (
              <span key={nick} className="text-xs bg-teal-50 text-teal-700 px-2 py-0.5 rounded-full font-medium">{nick}</span>
            ))}
          </div>
        )}
      </div>
    );
  }

  const cards = loading
    ? [1, 2, 3].map(i => <div key={i} className="h-48 rounded-2xl bg-gray-200 animate-pulse"/>)
    : events.length === 0
      ? (
        <div className="text-center py-14">
          <CalendarDays size={40} className="mx-auto text-gray-300 mb-3"/>
          <p className="text-gray-500">Belum ada jadwal mendatang</p>
        </div>
      )
      : events.map(ev => renderEventCard(ev));

  if (internal) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="page-title">Jadwal Misa</h1>
          <p className="page-subtitle">Jadwal mendatang yang sudah dipublish</p>
        </div>
        <div className="space-y-4">{cards}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-brand-800 text-white py-8 px-4 text-center">
        <h1 className="text-2xl font-black">SIGMA</h1>
        <p className="text-brand-200 text-sm">Jadwal Misdinar Paroki Kristus Raja Solo Baru</p>
        <p className="text-brand-300 text-xs italic mt-1">Serve the Lord with Gladness</p>
      </div>
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="space-y-5">{cards}</div>
        <div className="text-center pt-6">
          <a href="/login" className="btn-primary">Login ke SIGMA</a>
          <p className="text-xs text-gray-400 mt-3">
            Daftar? <a href="/daftar" className="text-brand-800 underline">Klik di sini</a>
          </p>
        </div>
      </div>
    </div>
  );
}

export function InternalSchedulePage() {
  return <PublicSchedulePage internal />;
}

export function NotFoundPage() {
  return (
    <div className="min-h-screen bg-brand-800 flex items-center justify-center text-white text-center p-6">
      <div>
        <Church size={48} className="mx-auto mb-4 text-brand-200"/>
        <h1 className="text-6xl font-black mb-2">404</h1>
        <p className="text-brand-200 text-lg mb-6">Halaman tidak ditemukan</p>
        <a href="/dashboard" className="bg-white text-brand-800 font-bold px-6 py-3 rounded-xl">Kembali</a>
      </div>
    </div>
);
}

export default ScheduleDailyPage;
