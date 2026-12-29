import DutyRoster from './DutyRoster';
import {usePreviewUX} from '../components/PreviewUX';
import {singleCurrentSlot} from '../lib/previewUX';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import jsQR from 'jsqr';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { supabase as supabaseTyped } from '../lib/supabase';
const supabase = supabaseTyped as any;
import { useAuth } from '../contexts/AuthContext';
import { parseQRValue, readScanLink } from '../lib/utils';
import { massSlots, slotLabel } from '../lib/swapUtils';
import { activeTrainingQRCandidates, SCAN_BEFORE_MIN, SCAN_AFTER_MIN, selectTrainingCandidate } from '../lib/trainingSelection';
import { jakartaDate, nextDate, jakartaLocalToISO } from '../lib/jakartaDate';
import { Modal } from '../components/ui/Modal';
import {
  CheckCircle, XCircle, AlertTriangle, Camera, QrCode,
  Clock, Shield, Keyboard, User, ChevronDown, CalendarClock,
} from 'lucide-react';
import toast from 'react-hot-toast';

// ─── Konstanta ──────────────────────────────────────────────
const AUTO_RETURN_SEC  = 4;


function dutyWindows(events: any[], dates: string[]) {
  return events.flatMap(event => massSlots(event)
    .filter(slot => dates.includes(slot.tanggal))
    .map(slot => ({
      event,
      slot: slot.slot,
      label: slotLabel(slot.slot, event.tipe_event, event.draft_note),
      min: Date.parse(slot.tanggal + 'T' + slot.jam.replace('.', ':') + '+07:00') / 60000,
    })));
}

function getNextWindowLabel(all: ReturnType<typeof dutyWindows>, now: number) {
  // "belum masuk window" = slot - SCAN_BEFORE_MIN masih di depan sekarang
  const upcoming = all.filter(a => a.min - SCAN_BEFORE_MIN > now).sort((a, b) => a.min - b.min);
  if (!upcoming.length) return null;
  const next = upcoming[0];
  const diff = next.min - SCAN_BEFORE_MIN - now;
  const hours = Math.floor(diff / 60);
  const mins  = diff % 60;
  return `${next.label} (lagi ${hours > 0 ? `${hours}j ` : ''}${mins}m)`;
}

// ═══════════════════════════════════════════════════════════
export default function ScanPage() {
  const { profile, canScan } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const cardLink = readScanLink(new URL(location.pathname + location.search, window.location.origin));
  const videoRef  = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream|null>(null);
  const animRef   = useRef<number|null>(null);
  const cameraRunRef = useRef(0);
  const processQRRef = useRef<(raw: string) => Promise<void>>(async () => {});
  const returnRef = useRef<ReturnType<typeof setInterval>|null>(null);

  const [scanning,  setScanning]  = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [scanProcessing, setScanProcessing] = useState(false);
  const [result,    setResult]    = useState<any>(null);
  const [countdown, setCountdown] = useState(0);
  const [camError,  setCamError]  = useState('');
  const simple=usePreviewUX();
  const [showManual, setShowManual]=useState(simple && !cardLink);
  const [rosterKey,setRosterKey]=useState('');
  const [other,setOther]=useState(false);
  const [manualNick,    setManualNick]    = useState('');
  const [manualLoading, setManualLoading] = useState(false);
  const [scanChoice, setScanChoice] = useState<{ name: string; options: { label: string; save: () => Promise<void> }[] } | null>(null);
  const [trainingChoice, setTrainingChoice] = useState<any>(null);
  const [choosingTraining, setChoosingTraining] = useState(false);

  // ── Override panel state ────────────────────────────────────
  // Muncul saat: (a) di luar window waktu, (b) tidak ada jadwal hari ini,
  // (c) user tidak ada di jadwal (walk-in), (d) input manual
  const [override, setOverride] = useState<{
    member:     any;
    parsed:     any;
    raw:        string;
    isAnomaly:  boolean;
    events:     any[];   // candidate events untuk dipilih
    reason:     string;  // alasan otomatis (kenapa override muncul)
  } | null>(null);

  // Form state di dalam override panel
  const [ovSlot, setOvSlot] = useState(0);
  const [ovEventId,        setOvEventId]        = useState('');
  const [ovDatetime,       setOvDatetime]       = useState(''); // "YYYY-MM-DDTHH:mm" WIB
  const [ovReason,         setOvReason]         = useState('');
  const [ovCustom,         setOvCustom]         = useState('');
  const [ovSubmitting,     setOvSubmitting]     = useState(false);
  const [unscannedMembers, setUnscannedMembers] = useState<any[]>([]);
  const [ovReplacedUserId, setOvReplacedUserId] = useState<string | null>(null);
  const [overrideTab,      setOverrideTab]      = useState<'substitusi' | 'walkin' | 'manual'>('substitusi');

  // Preset alasan override
  const OVERRIDE_PRESETS = [
    'Substitusi Mendadak (Tukar di Tempat)',
    'Tugas Tambahan Sukarela (Walk-In)',
    'Hadir tapi lupa scan',
    'Scan telat setelah misa',
    'Kamera tidak bisa baca QR',
    'Lainnya...',
  ];

  const startCamera = useCallback(async () => {
    const run = ++cameraRunRef.current;
    if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    setCameraStarting(true);
    setCamError('');
    try {
      let stream = streamRef.current;
      if (!stream?.getVideoTracks().some(track => track.readyState === 'live')) {
        stream?.getTracks().forEach(track => track.stop());
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (run !== cameraRunRef.current) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        streamRef.current = stream;
      }
      const video = videoRef.current;
      if (!video) throw new Error('Camera preview unavailable');
      if (video.srcObject !== stream) video.srcObject = stream;
      await video.play();
      if (run !== cameraRunRef.current) return;
      setScanning(true);
      scanLoop(run);
    } catch (error) {
      if (run !== cameraRunRef.current) return;
      console.warn('[scan] Kamera gagal dimulai', error instanceof Error ? error.name : 'UnknownError');
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
      setScanning(false);
      setCamError('Tidak dapat mengakses kamera. Izinkan akses di browser.');
    } finally {
      if (run === cameraRunRef.current) setCameraStarting(false);
    }
  }, []);

  const stopCamera = useCallback(() => {
    cameraRunRef.current++;
    streamRef.current?.getTracks().forEach((t: MediaStreamTrack) => t.stop());
    streamRef.current = null;
    if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    setCameraStarting(false);
    setScanning(false);
  }, []);

  function scanLoop(run: number) {
    animRef.current = requestAnimationFrame(() => {
      if (run !== cameraRunRef.current) return;
      const video  = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        scanLoop(run);
        return;
      }
      try {
        if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
        if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.drawImage(video, 0, 0);
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(frame.data, frame.width, frame.height);
        if (code?.data) {
          video.pause();
          setScanning(false);
          void submitQR(code.data, 'kamera');
        } else scanLoop(run);
      } catch (error) {
        console.warn('[scan] Bingkai kamera gagal dibaca', error instanceof Error ? error.name : 'UnknownError');
        stopCamera();
        setCamError('Gambar dari kamera gagal dibaca. Coba aktifkan kamera lagi.');
      }
    });
  }

  async function submitQR(raw: string, source: 'kamera' | 'tautan') {
    console.info('[scan] QR diterima', source);
    setScanProcessing(true);
    try { await processQRRef.current(raw); }
    finally { setScanProcessing(false); }
  }

  useEffect(() => {
    processQRRef.current = async raw => {
      try { await processQR(raw); }
      catch { showResult({ status: 'error', message: 'Pemindaian gagal diproses. Silakan coba lagi.' }); }
    };
  });
  useEffect(() => {
    if (!canScan) return;
    return () => { stopCamera(); if (returnRef.current) clearInterval(returnRef.current); };
  }, [canScan, stopCamera]);

  // ── Validasi & proses QR ───────────────────────────────────
  async function processQR(raw: any) {
    const parsed = parseQRValue(raw);
    if (!parsed) {
      showResult({ status:'error', message:'QR tidak dikenali. Format tidak valid.', raw }); return;
    }

    // 1. Cari user
    const { data: member, error: memberError } = await supabase
      .from('users')
      .select('id, nickname, myid, nama_panggilan, lingkungan, role, status, is_suspended')
      .eq('nickname', parsed.nickname.toLowerCase())
      .maybeSingle();
    if (memberError) {
      console.warn('[scan] Pencarian anggota gagal', memberError.code);
      showResult({ status:'error', message:'Gagal mencari data misdinar. Silakan coba lagi.' }); return;
    }
    if (!member) {
      showResult({ status:'error', message:`Misdinar "${parsed.nickname}" tidak ditemukan.` }); return;
    }
    if (member.is_suspended) {
      showResult({ status:'error', message:`${member.nama_panggilan} sedang disuspend.`, member }); return;
    }

    const isAnomaly = !parsed.myid || member.myid?.toUpperCase() !== parsed.myid.toUpperCase();

    // 3. Cari semua event relevan hari ini (tanggal_tugas, tanggal_latihan hari ini, atau besok untuk Slot 1 Sabtu)
    const scannedAt = new Date();
    const today = jakartaDate(scannedAt);
    const yesterday = jakartaDate(new Date(+scannedAt - 86400000));
    const tomorrow = nextDate(today);
    const following = nextDate(tomorrow);

    const { data: matchingEvents, error: eventError } = await supabase
      .from('events')
      .select('id, nama_event, tipe_event, tanggal_tugas, tanggal_latihan, latihan_hari_alt, perayaan, draft_note, jumlah_misa, status_event, latihan_times, is_misa_besar, min_sesi_latihan, tanpa_latihan, event_latihan(id)')
      .or([
        'tanggal_tugas.in.(' + [yesterday, today, tomorrow, following].join(',') + ')',
        'tanggal_latihan.eq.' + today,
        'latihan_hari_alt.eq.' + today,
        ...[yesterday, today, tomorrow].map(date => 'draft_note.ilike.*|' + date + '*'),
      ].join(','))
      .in('status_event', ['Akan_Datang','Berlangsung'])
      .not('is_draft', 'eq', true)
      .order('tanggal_tugas', { ascending: true });

    const { data: sessions, error: sessionError } = await supabase.from('event_latihan')
      .select('id,event_id,tanggal,jam,events!inner(id,nama_event,tipe_event,tanggal_tugas,tanggal_latihan,latihan_hari_alt,perayaan,draft_note,jumlah_misa,status_event,latihan_times,is_misa_besar,min_sesi_latihan,tanpa_latihan,is_draft,event_latihan(id))')
      .eq('tanggal', today).eq('events.is_draft', false).in('events.status_event', ['Akan_Datang','Berlangsung']);
    if (eventError || sessionError) {
      console.warn('[scan] Pencarian jadwal gagal', { event: eventError?.code, session: sessionError?.code });
      showResult({ status:'error', message:'Gagal memuat jadwal presensi.', member }); return;
    }
    const todayEvents: any[] = [...(matchingEvents || [])];
    for (const session of sessions || []) {
      const event = session.events as any;
      if (event && !todayEvents.some(existing => existing.id === event.id)) todayEvents.push(event);
    }

    // 4. Validasi: ada event hari ini?
    if (!todayEvents.length && parsed.type === 'latihan') {
      showResult({ status: 'warning', message: 'QR latihan hanya untuk sesi Misa Besar yang aktif. Untuk latihan mingguan, catat lewat Presensi Latihan.', member });
      return;
    }
    if (!todayEvents.length) {
      const msg = `Tidak ada event hari ini (${today}).`;
      const { data: recentEvents } = await supabase
        .from('events')
        .select('id, nama_event, perayaan, tipe_event, tanggal_tugas, tanggal_latihan, jumlah_misa, draft_note')
        .not('is_draft', 'eq', true)
        .lte('tanggal_tugas', following).order('tanggal_tugas', { ascending: false }).limit(60);
      openOverride({ member, parsed, raw, isAnomaly, events: recentEvents ?? [], reason: msg });
      return;
    }

    const trainingCandidates = parsed.explicitType === 'tugas' ? [] :
      activeTrainingQRCandidates(todayEvents, sessions || [], scannedAt);
    const trainingOnly = parsed.type === 'latihan';
    if (trainingOnly && !trainingCandidates.length) {
      showResult({ status: 'warning', message: 'QR latihan hanya untuk sesi Misa Besar yang aktif. Untuk latihan mingguan, catat lewat Presensi Latihan.', member });
      return;
    }

    const windows = dutyWindows(todayEvents, [yesterday, today, tomorrow]);
    const scanMinute = Math.floor(+scannedAt / 60000);
    const active = trainingOnly ? [] : windows.filter(window =>
      scanMinute >= window.min - SCAN_BEFORE_MIN && scanMinute <= window.min + SCAN_AFTER_MIN);
    const dutyEvents = todayEvents.filter(event => active.some(window => window.event.id === event.id));
    const eventIds = [...new Set(active.map(window => window.event.id))];
    const [{ data: assignments, error: assignmentError }, { data: swaps, error: swapError }] = eventIds.length ? await Promise.all([
      supabase.from('assignments').select('id,event_id,slot_number').eq('user_id', member.id).in('event_id', eventIds),
      supabase.from('swap_requests').select('assignment_id,assignments!inner(event_id,slot_number)')
        .eq('pengganti_id', member.id).eq('status', 'Replaced').in('assignments.event_id', eventIds),
    ]) : [{ data: [], error: null }, { data: [], error: null }];
    if (assignmentError || swapError) {
      showResult({ status:'error', message:'Gagal memeriksa penugasan misa.', member });
      return;
    }

    const matches = active.flatMap(window => {
      const assignment = (assignments || []).find((row: any) => row.event_id === window.event.id && row.slot_number === window.slot);
      const swap = (swaps || []).find((row: any) => row.assignments.event_id === window.event.id && row.assignments.slot_number === window.slot);
      if (!assignment && !swap) return [];
      return [{ ...window, assignmentId: assignment?.id || swap.assignment_id, isSwapReplace: !assignment }];
    });
    const dutyOptions = matches.map(match => ({
      label: (match.event.perayaan || match.event.nama_event) + ' · ' + match.label,
      save: () => saveScanRecord({
        member, parsed, eventId: match.event.id, slot: match.slot, assignmentId: match.assignmentId,
        isAnomaly: match.isSwapReplace ? false : isAnomaly,
        isWalkIn: match.isSwapReplace,
        walkInReason: match.isSwapReplace ? 'Pengganti resmi (swap disetujui)' : null,
        raw, activeWindows: [(match.event.perayaan || match.event.nama_event) + ' · ' + match.label],
        forceScanType: match.isSwapReplace ? 'walkin_tugas' : 'tugas', forceNoAnomaly: match.isSwapReplace,
      }),
    }));

    if (trainingOnly && trainingCandidates.length) {
      const candidates = trainingCandidates;
      const trainingEventIds = [...new Set(candidates.map(candidate => candidate.eventId))];
      const { data: assignments, error: assignmentError } = await supabase.from('assignments')
        .select('id,event_id').eq('user_id', member.id).in('event_id', trainingEventIds);
      if (assignmentError) { showResult({ status:'error', message:'Gagal memeriksa penugasan latihan.', member }); return; }
      const selected = selectTrainingCandidate(candidates, (assignments || []).map((a: any) => a.event_id));
      const context = { member, raw, isAnomaly, candidates };
      if (!selected) { setTrainingChoice(context); return; }
      await saveSelectedTraining(context, selected);
      return;
    }

    if (dutyOptions.length > 1 || (active.length > 1 && dutyOptions.length === 1)) {
      setScanChoice({ name: member.nama_panggilan, options: dutyOptions });
      return;
    }
    if (dutyOptions.length === 1) {
      await dutyOptions[0].save();
      return;
    }
    if (!active.length) {
      const next = getNextWindowLabel(windows, scanMinute);
      openOverride({ member, parsed, raw, isAnomaly, events: dutyEvents.length ? dutyEvents : todayEvents,
        reason: next ? 'Di luar jam scan. Berikutnya: ' + next : 'Tidak ada waktu scan tugas yang aktif.' });
      return;
    }

    openOverride({
      member, parsed, raw, isAnomaly, events: dutyEvents,
      reason: member.nama_panggilan + ' tidak memiliki jadwal tugas pada jam scan ini.',
    });
  }

  async function saveSelectedTraining(context: any, candidate: any) {
    const eventId = candidate.eventId;
    if (candidate.sessionId && candidate.event.is_misa_besar === true) {
      if (context.isAnomaly) { showResult({ status:'error', message:'MyID pada QR tidak cocok. Periksa kartu sebelum mencatat latihan.', member:context.member }); return; }
      const { data, error } = await supabase.rpc('record_latihan_scan', {
        p_event_id:eventId, p_latihan_id:candidate.sessionId, p_user_id:context.member.id, p_raw_qr:context.raw || null,
      });
      if (error || !data?.ok) {
        if (data?.error !== 'ALREADY_RECORDED') console.warn('[scan] Penyimpanan latihan gagal', error?.code || data?.error);
        showResult({ status:data?.error === 'ALREADY_RECORDED' ? 'warning' : 'error', message:data?.error === 'ALREADY_RECORDED' ? 'Kehadiran sesi ini sudah dicatat.' : 'Gagal menyimpan presensi latihan.', member:context.member });
        return;
      }
      showResult({ status:'success', message:`${context.member.nama_panggilan} hadir latihan.`, member:context.member,
        activeWindows: [candidate.event.perayaan || candidate.event.nama_event] });
      return;
    }
    showResult({ status: 'warning', message: 'Pilih sesi latihan Misa Besar yang aktif.', member: context.member });
  }

  // ── Simpan scan record ─────────────────────────────────────
  async function saveScanRecord({ member, parsed, eventId, slot, assignmentId, activeWindows, forceScanType }: any) {
    const { data, error } = await supabase.rpc('record_duty', {
      p_event:eventId, p_slot:slot, p_member:member.id, p_method:'qr',
      p_card:parsed.myid || null, p_assignment:assignmentId,
    });
    if (error) { showResult({status:'error', message:error.message, member}); return; }
    const message = data.duplicate ? 'Sudah tercatat' : data.pending ? 'Menunggu pemeriksaan PIC' : 'Tugas tercatat';
    showResult({ status: data.pending || data.duplicate ? 'warning' : 'success',
      message: member.nama_panggilan + ' · ' + message, member, scanType:forceScanType, activeWindows });
  }

  async function openOverride(opts: {
    member: any; parsed: any; raw: string; isAnomaly: boolean;
    events: any[]; reason: string;
  }) {
    // Default datetime = sekarang (WIB, format datetime-local)
    const nowWIB = new Date(Date.now() + 7 * 3600 * 1000);
    const localStr = nowWIB.toISOString().slice(0, 16); // "YYYY-MM-DDTHH:mm"
    const {data:allowed,error}=await supabase.rpc('pic_slots');
    if(error){showResult({status:'error', message:'Gagal memeriksa akses PIC. Coba lagi.'});return;}
    const events=opts.events.map(event=>({...event,allowedSlots:(allowed||[])
      .filter((s:any)=>s.event_id===event.id).map((s:any)=>s.slot)})).filter(e=>e.allowedSlots.length);
    if(!events.length){
      showResult({status:'warning',message:'Tidak ada jam misa terbit yang dapat Anda catat. Periksa penetapan akun PIC dengan administrator.'});
      return;
    }
    const eligible=(allowed || []).filter((s:any)=>events.some(event=>event.id===s.event_id));
    const selectedKey=simple && opts.raw.startsWith('manual:') && rosterKey;
    const selected=selectedKey && eligible.find((s:any)=>s.event_id+'/'+s.slot===selectedKey);
    if(selectedKey && !selected){showResult({status:'warning',message:'Jadwal berubah. Pilih kembali jam misa.'});return;}
    setOverride({...opts,events});
    const current=selected || (simple ? singleCurrentSlot<{event_id:string;slot:number;starts_at:string}>(eligible,Date.now()) : undefined);
    setOvEventId(current?.event_id || ''); setOvSlot(current?.slot || 0);
    setOvDatetime(localStr);
    setOvReason('');
    setOvCustom('');
    setOvSubmitting(false);
    setOvReplacedUserId(null);
    setOverrideTab(opts.raw.startsWith('manual:') ? 'manual' : 'substitusi');
    setUnscannedMembers([]);

  }

  useEffect(() => {
    let cancelled = false;
    setUnscannedMembers([]);
    setOvReplacedUserId(null);
    if (!ovEventId || !ovSlot || !override) return;
    supabase.from('assignments')
      .select('user_id, slot_number, users(id, nama_panggilan, lingkungan)')
      .eq('event_id', ovEventId).eq('slot_number',ovSlot)
      .then(({ data, error }: any) => {
        if (cancelled) return;
        if (error) { toast.error('Gagal memuat petugas acara.'); return; }
        setUnscannedMembers((data || []).map((row: any) => ({
          id: row.users?.id || row.user_id,
          nama_panggilan: row.users?.nama_panggilan || 'Anggota',
          lingkungan: row.users?.lingkungan || '',
          slot: row.slot_number,
        })));
      });
    return () => { cancelled = true; };
  }, [ovEventId, ovSlot, override]);

  // ── Konfirmasi override ─────────────────────────────────────
  async function doOverride(customReasonStr?: string, customReplacedId?: string) {
    if (!override || ovSubmitting) return;
    const finalReason = customReasonStr || (ovReason === 'Lainnya...' ? ovCustom.trim() : ovReason);
    if (!finalReason) { toast.error('Pilih atau isi alasan override'); return; }
    const event = override.events.find(candidate => candidate.id === ovEventId);
    if (!event || !ovSlot) { toast.error('Pilih acara dan jam misa.'); return; }

    setOvSubmitting(true);

    let timestamp: string;
    try {
      timestamp = jakartaLocalToISO(ovDatetime);
    } catch {
      setOvSubmitting(false);
      toast.error('Tanggal dan waktu WIB tidak valid.');
      return;
    }

    const { member, parsed, raw } = override;
    let assignedId:string|undefined;
    if(simple && overrideTab!=='substitusi'){
      const [direct,swap]=await Promise.all([
        supabase.from('assignments').select('id').eq('event_id',ovEventId).eq('slot_number',ovSlot).eq('user_id',member.id).maybeSingle(),
        supabase.from('swap_requests').select('assignment_id,assignments!inner(event_id,slot_number)')
          .eq('pengganti_id',member.id).eq('status','Replaced').eq('assignments.event_id',ovEventId).eq('assignments.slot_number',ovSlot).maybeSingle()
      ]);
      assignedId=direct.data?.id || swap.data?.assignment_id;
      if(direct.error || swap.error || (!!assignedId !== (overrideTab==='manual'))){
        setOvSubmitting(false);
        toast.error(direct.error || swap.error ? 'Jadwal gagal diperiksa. Coba lagi.' : assignedId
          ? 'Anggota sudah terjadwal. Pilih petugas sesuai jadwal.'
          : 'Periksa jam misa. Jika membantu, pilih jenis kehadiran yang sesuai.');
        return;
      }
    }
    const manual = raw.startsWith('manual:');
    const { data, error } = await supabase.rpc('record_duty', {
      p_assignment:assignedId || null, p_event:ovEventId, p_slot:ovSlot, p_member:member.id, p_time:timestamp,
      p_method:manual ? 'manual' : 'qr', p_reason:finalReason,
      p_card:manual ? null : parsed.myid || null,
      p_replaced:customReplacedId || (overrideTab === 'substitusi' ? ovReplacedUserId : null),
    });
    setOvSubmitting(false);
    if (error) { toast.error('Gagal simpan: ' + error.message); return; }

    setOverride(null);
    if(simple && manual)setShowManual(true);
    showResult({status:data.pending || data.duplicate ? 'warning' : 'success',
      message:member.nama_panggilan + ' · ' + (data.duplicate ? 'Sudah tercatat' : data.pending ? 'Menunggu pemeriksaan PIC' : 'Hadir'),
      member, scanType:'tugas', activeWindows:[event.nama_event + ' · Misa ' + ovSlot]});
  }

  // ── Show result + auto-return ──────────────────────────────
  function showResult(data: any) {
    setResult(data);
    if (returnRef.current) clearInterval(returnRef.current);
    if (data.status !== 'success') {
      setCountdown(0);
      return;
    }
    let sec = AUTO_RETURN_SEC;
    setCountdown(sec);
    returnRef.current = setInterval(() => {
      sec -= 1; setCountdown(sec);
      if (sec <= 0) { if (returnRef.current) clearInterval(returnRef.current); handleReset(); }
    }, 1000);
  }

  // ── Input manual (tanpa kartu) ──────────────────────────
  async function handleManualInput(e: React.FormEvent) {
    e.preventDefault();
    if (!manualNick.trim()) return;
    setManualLoading(true);
    stopCamera();

    const { data: member } = await supabase
      .from('users')
      .select('id, nickname, myid, nama_panggilan, lingkungan, role, status, is_suspended')
      .eq('nickname', manualNick.trim().toLowerCase())
      .maybeSingle();

    if (!member) {
      toast.error(`Username "${manualNick}" tidak ditemukan`);
      setManualLoading(false);
      return;
    }
    if (member.is_suspended) {
      toast.error(`${member.nama_panggilan} sedang disuspend`);
      setManualLoading(false);
      return;
    }

    const fakeParsed = { nickname: member.nickname, myid: member.myid, type: 'tugas', version: 'new' };

    setManualNick('');

    // Ambil event kandidat terbaru
    const { data: recentEvents, error:recentError } = await supabase
      .from('events')
      .select('id, nama_event, perayaan, tipe_event, tanggal_tugas, tanggal_latihan, jumlah_misa, draft_note')
      .not('is_draft', 'eq', true)
      .lte('tanggal_tugas', nextDate(jakartaDate(new Date()))).order('tanggal_tugas', { ascending: false }).limit(60);

    if(recentError){setManualLoading(false);toast.error('Gagal memuat acara. Coba lagi.');return;}
    await openOverride({
      member,
      parsed: fakeParsed,
      raw: `manual:${member.nickname}`,
      isAnomaly: true,
      events: recentEvents ?? [],
      reason: `Input manual oleh ${profile?.nama_panggilan} (tanpa kartu QR)`,
    });
    setShowManual(simple);setManualLoading(false);
  }

  function handleReset() {
    setResult(null); setOverride(null); setTrainingChoice(null); setScanChoice(null);
    setCountdown(0); if (returnRef.current) clearInterval(returnRef.current);
    if (streamRef.current) void startCamera();
    else if(simple && override?.raw.startsWith('manual:'))setShowManual(true);
  }

  if (!canScan) return (
    <div className="min-h-screen bg-black flex items-center justify-center text-white text-center p-6">
      <div>
        <QrCode size={48} className="mx-auto mb-4 text-gray-400"/>
        <p className="text-lg font-semibold">Hanya Pelatih/Pengurus/Admin</p>
      </div>
    </div>
  );

  const overrideEvent = override?.events.find(event => event.id === ovEventId);

  // ─── RENDER ─────────────────────────────────────────────────
  return (
    <div className={simple?'flex flex-col max-w-2xl mx-auto gap-2':'min-h-screen bg-gray-950 flex flex-col'}>
      <Modal open={!!scanChoice} onClose={handleReset} title="Pilih presensi">
        <p className="mb-3 text-sm">Pilih presensi yang akan dicatat untuk {scanChoice?.name}.</p>
        <div className="space-y-2">
          {scanChoice?.options.map(({ label, save }, index) => (
            <button key={index} type="button" className="btn-outline w-full justify-start"
              onClick={async () => {
                setScanChoice(null);
                try { await save(); }
                catch { showResult({ status: 'error', message: 'Gagal menyimpan presensi.' }); }
              }}>
              {label}
            </button>
          ))}
        </div>
      </Modal>
      <Modal open={!!trainingChoice} onClose={handleReset} title="Pilih acara latihan">
        <p className="text-sm text-gray-700 mb-3">Lebih dari satu acara memiliki latihan hari ini. Pilih acara untuk {trainingChoice?.member?.nama_panggilan}.</p>
        <div className="space-y-2">
          {trainingChoice?.candidates.map((candidate: any) => (
            <button key={`${candidate.eventId}:${candidate.sessionId || 'regular'}`} type="button" className="btn-secondary w-full text-left"
              disabled={choosingTraining}
              onClick={async () => {
                setChoosingTraining(true);
                const context = trainingChoice;
                setTrainingChoice(null);
                try { await saveSelectedTraining(context, candidate); }
                finally { setChoosingTraining(false); }
              }}>
              {candidate.event.perayaan || candidate.event.nama_event} ({candidate.event.tanggal_tugas}){candidate.jam ? ` · ${candidate.jam}` : ''}
            </button>
          ))}
        </div>
      </Modal>
      {simple ? <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">Presensi tugas</h1>
        {!result && !override && !cardLink && !scanChoice && !trainingChoice &&
          <button className="btn-outline min-h-11" disabled={scanProcessing||cameraStarting||manualLoading}
            onClick={()=>{stopCamera();setShowManual(!showManual);}}>
            {showManual?<><QrCode size={16}/> Gunakan QR</>:<><Keyboard size={16}/> Manual</>}
          </button>}
      </div> : <>
      <div className="flex items-center justify-between px-4 py-3 bg-black/50">
        <div className="flex items-center gap-2">
          <QrCode size={20} className="text-brand-400"/>
          <span className="text-white font-semibold">Scan Absensi</span>
        </div>
        <div className="flex items-center gap-2">
          {profile?.role && <span className="text-xs bg-brand-800/80 text-white px-2 py-0.5 rounded-lg">{profile.role}</span>}
          <button
            onClick={() => { stopCamera(); setShowManual(v => !v); setResult(null); setOverride(null); if (returnRef.current) clearInterval(returnRef.current); }}
            disabled={scanProcessing}
            className="flex items-center gap-1 text-xs bg-gray-800 text-gray-300 hover:bg-gray-700 px-2 py-1 rounded-lg transition-colors"
            title="Input manual tugas misa">
            <Keyboard size={13}/> Manual Tugas
          </button>
          <span className="text-xs text-gray-400">{profile?.nama_panggilan}</span>
        </div>
      </div>

      <Link to="/scan-latihan" className="mx-auto mt-3 text-sm text-white underline">Presensi Latihan</Link></>}

      {cardLink && (
        <div className="mx-auto mt-4 w-full max-w-sm space-y-3 rounded-xl bg-gray-900 p-4 text-white">
          <p className="text-sm">Kartu {cardLink.type} untuk <strong>{cardLink.nickname}</strong></p>
          <button type="button" className="btn-primary w-full" disabled={scanProcessing} onClick={() => {
            stopCamera();
            navigate(location.pathname, { replace: true });
            void submitQR(cardLink.raw, 'tautan');
          }}>
            Catat presensi {cardLink.type}
          </button>
        </div>
      )}

      <div className={simple?'relative flex justify-center mt-3':'flex-1 flex items-center justify-center relative p-4'}>

        {/* Manual input form */}
        {showManual && !result && !override && (
          <div className={simple?'w-full space-y-3':'bg-gray-900 rounded-2xl p-6 max-w-sm w-full'}>
            {simple && <>
              <DutyRoster revision={0} attendance onScope={setRosterKey}/>
              <button className="btn-outline w-full min-h-11" aria-expanded={other} onClick={()=>setOther(!other)}>{other?'Tutup pencarian':'Cari anggota atau pengganti'}</button>
            </>}
            {(!simple || other) && <>
            {simple ? <label htmlFor="manual-member" className="block font-semibold mb-3">Nama pengguna anggota</label> :
            <div className="text-center mb-4">
              <div className="w-12 h-12 bg-gray-800 rounded-full flex items-center justify-center mx-auto mb-2">
                <Keyboard size={22} className="text-brand-400"/>
              </div>
              <h3 className="text-white font-bold">Input Manual</h3>
              <p className="text-gray-400 text-xs mt-1">Untuk anggota yang tidak membawa kartu QR</p>
            </div>}
            <form onSubmit={handleManualInput} className="space-y-3">
              <div>
                {!simple && <label className="text-gray-400 text-xs mb-1 block">Username / Nickname</label>}
                <input
                  type="text"
                  id="manual-member" className={simple?'input min-h-11':'w-full bg-gray-800 text-white rounded-xl px-4 py-3 text-sm border border-gray-700 focus:border-brand-500 focus:outline-none placeholder-gray-500'}
                  placeholder="Contoh: rafa, satrio, beni..."
                  value={manualNick}
                  onChange={e => setManualNick(e.target.value.toLowerCase().trim())}
                  autoFocus={!simple}
                  autoCapitalize="none"
                  autoCorrect="off"
                />
              </div>
              <button type="submit" disabled={manualLoading || !manualNick.trim()}
                className="w-full py-3 bg-brand-800 hover:bg-brand-700 text-white rounded-xl text-sm font-semibold disabled:opacity-50 transition-colors flex items-center justify-center gap-2">
                {manualLoading ? <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"/> Mencari...</> : <><User size={15}/> {simple?'Cari anggota':'Cari & Scan Manual'}</>}
              </button>
              {!simple && <button type="button" onClick={() => setShowManual(false)}
                className="w-full py-2 text-gray-400 text-sm hover:text-white">
                ← Kembali ke Kamera
              </button>}
            </form></>}
          </div>
        )}

        {/* Camera */}
          <div className={showManual || result || override || trainingChoice || scanChoice ? 'hidden' : 'relative'}>
            <video ref={videoRef} className="max-w-full max-h-[70vh] rounded-xl" playsInline muted/>
            <canvas ref={canvasRef} className="hidden"/>
            {scanning && (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="qr-viewfinder"/>
                <p className="absolute bottom-6 text-white/80 text-sm">Arahkan QR Code ke kamera</p>
              </div>
            )}
            {!scanning && (
              <div className="bg-gray-900 flex flex-col items-center justify-center p-6 rounded-xl">
                <Camera size={48} className="text-gray-500 mb-4"/>
                {camError && <p role="alert" className="text-white text-sm text-center">{camError}</p>}
                <button type="button" onClick={startCamera} disabled={cameraStarting || scanProcessing} className="mt-4 btn-primary">
                  {scanProcessing ? 'Memeriksa QR…' : cameraStarting ? 'Menunggu kamera…' : camError ? 'Coba lagi' : 'Aktifkan kamera'}
                </button>
              </div>
            )}
          </div>

        {/* ── OVERRIDE PANEL — muncul untuk semua Pengurus+ ── */}
        {override && (
          <div className="bg-gray-900 rounded-2xl p-5 w-full max-w-md overflow-y-auto max-h-[90vh]">
            {/* Header */}
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-yellow-900/50 rounded-xl flex items-center justify-center shrink-0">
                <Shield size={20} className="text-yellow-400"/>
              </div>
              <div>
                <h3 className="text-white font-bold text-base">{simple?'Catat kehadiran':'Override Absensi'}</h3>
                <p className="text-gray-400 text-xs">Periksa identitas dan jam sebelum menyimpan.</p>
              </div>
            </div>

            {/* Member card */}
            <div className="bg-gray-800 rounded-xl p-3 mb-4 flex items-center gap-3">
              <div className="w-9 h-9 bg-brand-800 rounded-full flex items-center justify-center text-white font-bold text-sm shrink-0">
                {override.member?.nama_panggilan?.[0]?.toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="text-white text-sm font-semibold truncate">{override.member?.nama_panggilan}</p>
                <p className="text-gray-400 text-xs">{override.member?.lingkungan}</p>
              </div>
            </div>

            {/* Penyebab */}
            <div className="bg-yellow-900/20 border border-yellow-800/40 rounded-xl px-3 py-2 mb-4">
              <p className="text-yellow-300 text-xs leading-relaxed">{override.reason}</p>
            </div>

            <fieldset disabled={ovSubmitting} className="space-y-3">
              {simple ? <label className="block text-gray-200 text-sm">Misa dan jam tugas
                <select className="w-full mt-1 bg-gray-800 rounded-xl p-3 text-white" value={ovEventId && ovSlot?ovEventId+'/'+ovSlot:''}
                  onChange={e=>{
                    const [id,n]=e.target.value.split('/');
                    setOvEventId(id);setOvSlot(Number(n)||0);setOvReason('');setOvCustom('');setOvReplacedUserId(null);setOverrideTab('manual');
                  }}>
                  <option value="">Pilih jadwal PIC</option>
                  {override.events.flatMap(ev=>massSlots(ev).filter(s=>ev.allowedSlots.includes(s.slot)).map(s=>
                    <option key={ev.id+'/'+s.slot} value={ev.id+'/'+s.slot} disabled={!s.jam}>{s.tanggal} · {s.jam} WIB · Misa {s.slot} · {ev.perayaan||ev.nama_event}</option>))}
                </select>
                {overrideEvent && <span className="block text-amber-300 mt-2">{overrideEvent.perayaan||overrideEvent.nama_event} · Misa {ovSlot}</span>}
              </label> : <>
              {/* Pilih Event */}
              <div>
                <label className="text-gray-400 text-xs mb-1 block">
                  Acara / Event <span className="text-red-400">*</span>
                </label>
                <div className="relative">
                  <select
                    className="w-full bg-gray-800 text-white rounded-xl px-3 py-2.5 text-sm border border-gray-700 focus:border-brand-500 focus:outline-none appearance-none pr-8"
                    value={ovEventId}
                    onChange={e => { setOvEventId(e.target.value); setOvSlot(0); setOvReason(''); }}
                  >
                    <option value="">— Pilih event —</option>
                    {override.events.map((ev: any) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.tanggal_tugas || ev.tanggal_latihan} · {ev.perayaan || ev.nama_event}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"/>
                </div>
              </div>

              <select className="w-full rounded-xl bg-gray-800 text-white p-3" aria-label="Jam misa" value={ovSlot}
                onChange={e => {setOvSlot(Number(e.target.value)); setOvReason('');}}>
                <option value={0}>Pilih jam misa</option>
                {overrideEvent && massSlots(overrideEvent).filter(s=>overrideEvent.allowedSlots.includes(s.slot)).map(s => <option key={s.slot} value={s.slot} disabled={!s.jam}>
                  {s.tanggal} · {s.jam || 'Periksa jadwal'} WIB · Misa {s.slot}
                </option>)}
              </select>
              </>}
              {/* Waktu scan (bisa diubah ke waktu asli) */}
              <div>
                <label className="text-gray-400 text-xs mb-1 flex items-center gap-1">
                  <CalendarClock size={12}/> Waktu Hadir (WIB) <span className="text-red-400">*</span>
                  <span className="text-gray-500 ml-1">{override.raw.startsWith('manual:')?'— isi waktu hadir sebenarnya':'— QR memakai waktu server'}</span>
                </label>
                <input
                  type="datetime-local" disabled={!override.raw.startsWith('manual:')}
                  className="w-full bg-gray-800 text-white rounded-xl px-3 py-2.5 text-sm border border-gray-700 focus:border-brand-500 focus:outline-none"
                  value={ovDatetime}
                  onChange={e => setOvDatetime(e.target.value)}
                />
              </div>

              {simple ? <>
                <label className="block text-gray-200 text-sm">Jenis kehadiran
                  <select className="mt-1 w-full bg-gray-800 text-white rounded-xl p-3" value={overrideTab} onChange={e=>{
                    const mode=e.target.value as typeof overrideTab;
                    setOverrideTab(mode);setOvReplacedUserId(null);setOvCustom('');
                    setOvReason(mode==='walkin'?'Tugas tambahan sukarela':'');
                  }}>
                    <option value="manual">Petugas sesuai jadwal</option>
                    <option value="substitusi">Gantikan petugas</option>
                    <option value="walkin">Bantu tanpa menggantikan</option>
                  </select>
                </label>
                {overrideTab==='substitusi' && <label className="block text-sm text-gray-200">Petugas yang diganti
                  <select className="mt-1 w-full bg-gray-800 text-white rounded-xl p-3" value={ovReplacedUserId||''} disabled={!ovSlot}
                    onChange={e=>{
                      const person=unscannedMembers.find(m=>m.id===e.target.value);
                      setOvReplacedUserId(person?.id||null);setOvReason(person?'Menggantikan '+person.nama_panggilan:'');
                    }}>
                    <option value="">Pilih petugas asal</option>
                    {unscannedMembers.filter(m=>m.id!==override.member.id).map(m=><option key={m.id} value={m.id}>{m.nama_panggilan} · {m.lingkungan}</option>)}
                  </select></label>}
                {overrideTab==='manual' ? <label className="block text-sm text-gray-200">Alasan pencatatan
                  <select className="mt-1 w-full bg-gray-800 text-white rounded-xl p-3" value={ovReason} onChange={e=>setOvReason(e.target.value)}>
                    <option value="">Pilih alasan</option>
                    <option>Tidak membawa kartu</option>
                    {OVERRIDE_PRESETS.slice(2).map(p=><option key={p}>{p}</option>)}
                  </select>
                  {ovReason==='Lainnya...' && <input aria-label="Alasan lain" className="input mt-2" value={ovCustom} onChange={e=>setOvCustom(e.target.value)}/>}
                </label> : <p className="text-sm text-amber-300">PIC akan memeriksa kehadiran ini.</p>}
              </> : <>
              {/* Smart 2-Mode Mode Switcher */}
              <div>
                <label className="text-gray-400 text-xs mb-1 block">Mode Override &amp; Walk-In Presensi</label>
                <div className="flex gap-1.5 bg-gray-800 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setOverrideTab('substitusi')}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      overrideTab === 'substitusi' ? 'bg-purple-700 text-white shadow-sm' : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    🔄 Substitusi Mendadak
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverrideTab('walkin')}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      overrideTab === 'walkin' ? 'bg-blue-700 text-white shadow-sm' : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    ➕ Tugas Tambahan
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverrideTab('manual')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      overrideTab === 'manual' ? 'bg-gray-700 text-white shadow-sm' : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    ⚙️ Preset
                  </button>
                </div>
              </div>

              {/* MODE A: Substitusi Mendadak 1-Tap List */}
              {overrideTab === 'substitusi' && (
                <div className="bg-purple-950/40 border border-purple-800/50 rounded-xl p-3 space-y-2">
                  <p className="text-xs text-purple-200 font-semibold">
                    Pilih nama misdinar yang digantikan di Misa ini (1-Tap):
                  </p>
                  {unscannedMembers.length === 0 ? (
                    <p className="text-[11px] text-gray-400 italic py-1">Tidak ada anggota penugasan yang tercatat belum scan untuk acara ini.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                      {unscannedMembers.map((m: any) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setOvReplacedUserId(m.id);
                            const reasonStr = `Substitusi Mendadak: Menggantikan ${m.nama_panggilan}`;
                            setOvReason(reasonStr);
                            doOverride(reasonStr, m.id);
                          }}
                          className={`text-left p-2 rounded-lg border text-xs transition-all flex items-center justify-between ${
                            ovReplacedUserId === m.id
                              ? 'bg-purple-700 border-purple-400 text-white font-bold'
                              : 'bg-gray-800/80 border-gray-700 text-gray-200 hover:bg-purple-900/50'
                          }`}
                        >
                          <div>
                            <div className="font-semibold">{m.nama_panggilan}</div>
                            <div className="text-[10px] text-gray-400">{m.lingkungan || 'Misdinar'}</div>
                          </div>
                          <span className="text-[10px] bg-purple-900 text-purple-200 px-1.5 py-0.5 rounded font-mono">
                            {slotLabel(m.slot, overrideEvent?.tipe_event, overrideEvent?.draft_note, overrideEvent?.tanggal_tugas)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* MODE B: Tugas Tambahan Sukarela (Walk-In) */}
              {overrideTab === 'walkin' && (
                <div className="bg-blue-950/40 border border-blue-800/50 rounded-xl p-3 space-y-3 text-center">
                  <p className="text-xs text-blue-200">
                    Anggota hadir sukarela membantu tugas Misa tanpa menggantikan posisi siapa pun.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const reasonStr = 'Tugas Tambahan Sukarela (Walk-In)';
                      setOvReason(reasonStr);
                      setOvReplacedUserId(null);
                      doOverride(reasonStr, undefined);
                    }}
                    className="w-full py-2.5 bg-blue-700 hover:bg-blue-600 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 shadow-md transition-all"
                  >
                    <span>➕ Simpan Presensi Walk-In Sukarela</span>
                  </button>
                </div>
              )}

              {/* MODE C: Preset Manual */}
              {overrideTab === 'manual' && (
                <div>
                  <label className="text-gray-400 text-xs mb-1 block">
                    Alasan Override Manual <span className="text-red-400">*</span>
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 mb-2">
                    {OVERRIDE_PRESETS.map(p => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setOvReason(p)}
                        className={[
                          'text-left px-3 py-2 rounded-lg text-xs border transition-colors leading-tight',
                          ovReason === p
                            ? 'bg-brand-900 border-brand-600 text-white'
                            : 'bg-gray-800 border-gray-700 text-gray-300 hover:border-gray-600',
                          p === 'Lainnya...' ? 'col-span-2' : '',
                        ].join(' ')}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  {ovReason === 'Lainnya...' && (
                    <input
                      className="w-full bg-gray-800 text-white rounded-xl px-3 py-2.5 text-sm border border-gray-700 focus:border-brand-500 focus:outline-none placeholder-gray-500"
                      placeholder="Tulis alasan..."
                      value={ovCustom}
                      onChange={e => setOvCustom(e.target.value)}
                      autoFocus
                    />
                  )}
                </div>
              )}
              </>}
            </fieldset>

            {/* Actions */}
            <div className="mt-4 space-y-2">
              <button
                onClick={() => doOverride()}
                disabled={ovSubmitting || (simple && overrideTab==='substitusi' && !ovReplacedUserId) || !ovEventId || !ovSlot || !ovReason || (ovReason === 'Lainnya...' && !ovCustom.trim())}
                className="w-full py-3 bg-brand-800 hover:bg-brand-700 disabled:opacity-40 text-white rounded-xl text-sm font-semibold transition-colors flex items-center justify-center gap-2"
              >
                {ovSubmitting
                  ? <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"/> Menyimpan...</>
                  : <><Shield size={15}/> {simple?'Simpan kehadiran':'Konfirmasi Override'}</>
                }
              </button>
              <button disabled={ovSubmitting} onClick={handleReset} className="w-full py-2 text-gray-400 text-sm hover:text-white transition-colors">
                Batal
              </button>
            </div>
          </div>
        )}

        {/* Result overlay */}
        {result && (
          <div className="bg-gray-900 rounded-2xl p-8 max-w-sm w-full text-center">
            {result.status === 'success'  && <CheckCircle size={64}  className="text-green-400 mx-auto mb-4"/>}
            {result.status === 'warning'  && <AlertTriangle size={64} className="text-yellow-400 mx-auto mb-4"/>}
            {result.status === 'error'    && <XCircle size={64}      className="text-red-400 mx-auto mb-4"/>}
            {result.status === 'invalid'  && (
              <div className="mx-auto mb-4 w-16 h-16 bg-red-900/30 rounded-full flex items-center justify-center">
                <Clock size={40} className="text-red-400"/>
              </div>
            )}

            <h3 className={`font-bold text-xl mb-2 ${
              result.status === 'success' ? 'text-green-300' :
              result.status === 'warning' ? 'text-yellow-300' :
              result.status === 'invalid' ? 'text-red-300' : 'text-red-300'
            }`}>
              {result.status === 'success' ? 'Berhasil' :
               result.status === 'warning' ? 'Anomali' :
               result.status === 'invalid' ? 'Scan Tidak Valid' : 'Gagal'}
            </h3>

            <p className="text-gray-200 text-sm mb-2 whitespace-pre-line">{result.message}</p>

            {result.status === 'invalid' && result.nextWindow && (
              <div className="mt-2 py-1.5 px-3 bg-blue-900/30 rounded-lg">
                <p className="text-blue-400 text-xs flex items-center gap-1 justify-center">
                  <Clock size={11}/> {result.nextWindow}
                </p>
              </div>
            )}

            {result.member && (
              <div className="bg-gray-800 rounded-xl p-3 mt-3 text-left">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 bg-brand-800 rounded-full flex items-center justify-center text-white font-bold text-sm">
                    {result.member.nama_panggilan?.[0]?.toUpperCase()}
                  </div>
                  <div>
                    <p className="text-white text-sm font-semibold">{result.member.nama_panggilan}</p>
                    <p className="text-gray-400 text-xs">{result.member.lingkungan}</p>
                  </div>
                </div>
                {result.activeWindows?.length > 0 && (
                  <p className="text-green-400 text-xs mt-2">Acara tercatat · {result.activeWindows.join(', ')}</p>
                )}
              </div>
            )}

            {result.isLegacy && (
              <div className="mt-2 py-1.5 px-3 bg-yellow-900/30 rounded-lg">
                <p className="text-yellow-400 text-xs">⚠️ QR lama — disarankan update kartu</p>
              </div>
            )}

            <div className="mt-6">
              {countdown > 0 && (
                <>
                  <p className="text-gray-400 text-sm mb-2">
                    Kembali dalam <span className="font-bold text-white">{countdown}</span>s
                  </p>
                  <div className="w-full bg-gray-700 rounded-full h-1.5 mb-4">
                    <div className="bg-brand-600 h-1.5 rounded-full transition-all duration-1000"
                      style={{ width: `${(countdown / AUTO_RETURN_SEC) * 100}%` }}/>
                  </div>
                </>
              )}
              <button onClick={handleReset} className="btn-primary w-full">Scan Berikutnya</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
