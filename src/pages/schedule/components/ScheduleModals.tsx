import React, { useState } from 'react';
import { Check, X, UserCheck, AlertTriangle, Plus, Trash2, CalendarDays } from 'lucide-react';
import { supabase as supabaseTyped } from '@/lib/supabase';
const supabase = supabaseTyped as any;
import { DUTY_PARTICIPANT_ROLES } from '@/lib/dutyRotation';
import { fetchAllPages } from '@/lib/pagination';
import { formatDate } from '@/lib/utils';
import { massSlots, parseSlotScheduleUniversal, serializeMassSlots, slotLabel, type ParsedSlotSchedule } from '@/lib/swapUtils';
import toast from 'react-hot-toast';

const WARNA_OPTIONS  = ['Hijau','Merah','Putih','Ungu','MerahMuda','Hitam'];

// --- Komponen EditPetugasSection dari file asli ---
function EditPetugasSection({ ev, onSaved }: { ev: any, onSaved: () => void }) {
  const [members, setMembers] = useState<any[]>([]);
  const [assigns, setAssigns] = useState<any>({});
  const [search,  setSearch]  = useState<any>({});
  const [open,    setOpen]    = useState<any>({});
  const [saving,  setSaving]  = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [originalAssignments, setOriginalAssignments] = useState<{ id: string; user_id: string; slot_number: number; position: number; users?: { nama_panggilan: string } }[]>([]);

  const nSlots = massSlots(ev).length;

  React.useEffect(() => {
    if (!ev?.id || loaded) return;
    (async () => {
      try {
        const [eligibleMembers, { data: assignments, error }] = await Promise.all([
          fetchAllPages<{ id: string; nama_panggilan: string; nickname?: string; lingkungan?: string }>((from, to) =>
            supabase.from('users').select('id, nickname, nama_panggilan, lingkungan, pendidikan')
              .eq('status', 'Active').eq('is_suspended', false).eq('status_jadwal','Siap_Bertugas').in('role', DUTY_PARTICIPANT_ROLES.filter(role=>role!=='Misdinar_Retired'))
              .order('nama_panggilan').order('id').range(from, to)),
          supabase.from('assignments').select('id, slot_number, user_id, position, users(nama_panggilan)')
            .eq('event_id', ev.id).order('position'),
        ]);
        if (error) throw error;
        setMembers(eligibleMembers);
        setOriginalAssignments(assignments || []);
        const bySlot: Record<number, string[]> = {};
        for (const assignment of assignments || []) {
          (bySlot[assignment.slot_number] ??= []).push(assignment.user_id);
        }
        setAssigns(bySlot);
        setLoaded(true);
      } catch {
        setLoadError(true);
      }
    })();
  }, [ev?.id]);

  const [slotLimits, setSlotLimits] = useState<Record<number, number>>({});

  function toggleMember(slot: number, userId: string) {
    const limit = slotLimits[slot] ?? massSlots(ev).find(entry => entry.slot === slot)?.quota ?? ev.jumlah_petugas ?? 8;
    setAssigns((prev: any) => {
      const cur = prev[slot] || [];
      const isAlreadySelected = cur.includes(userId);
      if (!isAlreadySelected && Object.values<string[]>(prev).some(ids => ids.includes(userId))) {
        toast.error('Petugas sudah dipilih untuk misa lain pada acara ini.');
        return prev;
      }
      if (!isAlreadySelected && cur.length >= limit) {
        toast.error(`Slot ini sudah mencapai batas target (${limit} orang, Maksimal 30).`);
        return prev;
      }
      return {
        ...prev,
        [slot]: isAlreadySelected
          ? cur.filter((id: string) => id !== userId)
          : [...cur, userId],
      };
    });
  }

  async function savePetugas() {
    setSaving(true);
    try {
      const rows: { event_id: string; user_id: string; slot_number: number; position: number }[] = [];
      for (let slot = 1; slot <= nSlots; slot++) {
        (assigns[slot] || []).forEach((userId: string, i: number) => {
          rows.push({ event_id: ev.id, user_id: userId, slot_number: slot, position: i + 1 });
        });
      }
      const previousByUser = new Map(originalAssignments.map(row => [row.user_id, row]));
      const changed = rows.filter(row => {
        const previous = previousByUser.get(row.user_id);
        return previous?.slot_number !== row.slot_number || previous.position !== row.position;
      });
      if (changed.length) {
        const { error } = await supabase.from('assignments').upsert(changed, { onConflict: 'event_id,user_id' });
        if (error) throw error;
      }

      const selected = new Set(rows.map(row => row.user_id));
      const removed = originalAssignments.filter(row => row.slot_number <= nSlots && !selected.has(row.user_id));
      if (removed.length) {
        const { error } = await supabase.from('assignments').delete().eq('event_id', ev.id)
          .in('id', removed.map(row => row.id));
        if (error) throw error;
      }
      toast.success('Petugas diperbarui.');
      onSaved();
    } catch (error: any) {
      toast.error('Gagal menyimpan petugas: ' + error.message);
    } finally {
      setSaving(false);
    }
  }

  if (loadError) return <p role="alert" className="text-sm text-red-600">Daftar petugas gagal dimuat.</p>;
  if (!loaded) return <div className="text-xs text-gray-400 text-center py-2">Memuat data petugas…</div>;

  return (
    <div className="border-t border-gray-100 pt-4 mt-2">
      <h4 className="font-semibold text-gray-700 mb-3 text-sm flex items-center gap-2">
        <UserCheck size={15} className="text-green-600"/> Edit Petugas per Slot
      </h4>
      {Array.from({length: nSlots}, (_,i) => i+1).map(slot => {
        const label = slotLabel(slot, ev.tipe_event, ev.draft_note, ev.tanggal_tugas);
        const selected = assigns[slot] || [];
        const q = (search[slot] || '').toLowerCase();
        const filtered = members.filter(m =>
          m.nama_panggilan?.toLowerCase().includes(q) ||
          m.nickname?.toLowerCase().includes(q) ||
          m.lingkungan?.toLowerCase().includes(q)
        );
        const isOpen = !!open[slot];
        const curLimit = slotLimits[slot] ?? massSlots(ev).find(entry => entry.slot === slot)?.quota ?? ev.jumlah_petugas ?? 8;
        return (
          <div key={slot} className="mb-3">
            <div className="flex items-center justify-between px-3 py-2 rounded-xl border border-gray-200 hover:border-brand-800 transition-colors bg-white dark:bg-slate-900">
              <button type="button"
                onClick={() => setOpen((p: any) => ({...p, [slot]: !p[slot]}))}
                className="flex-1 text-left flex items-center justify-between">
                <span className="text-xs font-bold text-gray-700 dark:text-slate-200">{label}</span>
                <span className="text-xs text-gray-500 dark:text-slate-400 mr-3">
                  {selected.length} / {curLimit} Terisi ▾
                </span>
              </button>
              <div className="flex items-center gap-1 shrink-0">
                <span className="text-[10px] text-gray-400">Target:</span>
                <select
                  value={curLimit}
                  onChange={e => {
                    const val = Number(e.target.value);
                    setSlotLimits(p => ({ ...p, [slot]: val }));
                  }}
                  className="text-[11px] bg-gray-100 dark:bg-slate-800 text-gray-800 dark:text-slate-200 rounded px-1 py-0.5 border border-gray-300 dark:border-slate-700 font-medium"
                >
                  {Array.from({ length: 30 }, (_, i) => i + 1).map(n => (
                    <option key={n} value={n}>{n} org</option>
                  ))}
                </select>
              </div>
            </div>
            {selected.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1.5 px-1">
                {selected.map((uid: string) => {
                  const m = members.find(x => x.id === uid)
                    || originalAssignments.find(row => row.user_id === uid)?.users;
                  return m ? (
                    <button key={uid} type="button" onClick={() => toggleMember(slot, uid)}
                      className="text-[10px] bg-green-100 text-green-800 px-2 py-0.5 rounded-full flex items-center gap-1 hover:bg-red-100 hover:text-red-700 transition-colors">
                      {m.nama_panggilan} ×
                    </button>
                  ) : null;
                })}
              </div>
            )}
            {isOpen && (
              <div className="mt-1 border border-gray-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-lg bg-white dark:bg-slate-900 z-20 relative">
                <div className="p-2 border-b border-gray-100 dark:border-slate-800">
                  <input autoFocus type="text" className="input text-sm py-1.5" placeholder="Cari nama, lingkungan…"
                    value={search[slot] || ''} onChange={e => setSearch((p:any) => ({...p, [slot]: e.target.value}))} />
                </div>
                <div className="max-h-52 overflow-y-auto">
                  {filtered.length === 0 && <p className="text-xs text-gray-400 dark:text-slate-500 text-center py-3">Tidak ditemukan</p>}
                  {filtered.map(m => {
                    const isSel = selected.includes(m.id);
                    return (
                      <button key={m.id} type="button" onClick={() => toggleMember(slot, m.id)}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors border-b border-gray-50 dark:border-slate-800/60 last:border-0 ${isSel ? 'bg-green-50 dark:bg-green-950/40' : ''}`}>
                        <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${isSel ? 'bg-green-500 border-green-500' : 'border-gray-300 dark:border-slate-700'}`}>
                          {isSel && <Check size={10} className="text-white"/>}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-gray-800 dark:text-slate-100 truncate">{m.nama_panggilan}</p>
                          <p className="text-[10px] text-gray-400 dark:text-slate-400">{m.pendidikan} · {m.lingkungan}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="p-2 border-t border-gray-100 dark:border-slate-800">
                  <button type="button" onClick={() => setOpen((p:any) => ({...p, [slot]: false}))}
                    className="btn-outline btn-sm w-full text-xs">Tutup</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      <button onClick={savePetugas} disabled={saving} className="btn-primary btn-sm w-full gap-2 mt-2">
        <Check size={14}/> {saving ? 'Menyimpan…' : 'Simpan Petugas'}
      </button>
    </div>
  );
}

// ── PIC Editor per slot (dinamis) ────────────────────────────────
function PicSlotEditor({ slot, slotLabel, pics, setPics, picOptions }: {
  slot: number;
  slotLabel: string;
  pics: { account_id?:string; slot: number; nama: string; hp: string; urutan: number }[];
  setPics: (fn: (prev: any[]) => any[]) => void;
  picOptions: any[];
}) {
  const staffOptions = picOptions.filter((p: any) =>
    ['Administrator', 'Pengurus', 'Pendamping', 'Pelatih'].includes(p.role)
  );

  function addPic() {
    const maxUrutan = pics.filter(p => p.slot === slot).reduce((m, p) => Math.max(m, p.urutan), 0);
    setPics(prev => [...prev, { slot, nama: '', hp: '', urutan: maxUrutan + 1 }]);
  }

  function removePic(urutan: number) {
    setPics(prev => {
      const filtered = prev.filter(p => !(p.slot === slot && p.urutan === urutan));
      // reindex urutan
      let idx = 1;
      return filtered.map(p => p.slot === slot ? { ...p, urutan: idx++ } : p);
    });
  }

  function updatePic(urutan: number, nick: string) {
    const found = staffOptions.find((p: any) => p.nickname === nick);
    const hp = found ? (found.hp_anak || found.hp_ortu || '') : '';
    const nama = found ? (found.nama_panggilan || nick) : nick;
    setPics(prev => prev.map(p =>
      p.slot === slot && p.urutan === urutan ? { ...p, nama, hp, account_id: found?.id } : p
    ));
  }

  const slotPics = pics.filter(p => p.slot === slot).sort((a, b) => a.urutan - b.urutan);

  return (
    <div className="p-3 bg-gray-50 rounded-xl">
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-bold text-gray-600">{slotLabel}</p>
        <button type="button" onClick={addPic}
          className="text-[11px] text-brand-800 hover:text-brand-600 flex items-center gap-0.5 font-medium">
          <Plus size={11}/> Tambah PIC
        </button>
      </div>
      {slotPics.length === 0 && (
        <p className="text-[11px] text-gray-400 italic">Belum ada PIC — klik Tambah PIC</p>
      )}
      <div className="space-y-2">
        {slotPics.map((p, i) => (
          <div key={p.urutan} className="flex items-center gap-2">
            <span className="text-[10px] text-gray-400 w-4 shrink-0">{i + 1}.</span>
            <select
              className="input text-xs flex-1"
              value={staffOptions.find((o: any) => o.id === p.account_id)?.nickname || ''}
              onChange={e => updatePic(p.urutan, e.target.value)}
            >
              <option value="">— Pilih PIC —</option>
              {staffOptions.map((o: any) => (
                <option key={o.id} value={o.nickname}>{o.nama_panggilan} (@{o.nickname}) · {o.role}</option>
              ))}
            </select>
            {p.hp && <span className="text-[10px] text-gray-400 shrink-0">📱 {p.hp}</span>}
            <button type="button" onClick={() => removePic(p.urutan)}
              className="text-red-400 hover:text-red-600 shrink-0">
              <Trash2 size={13}/>
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Jadwal Latihan Editor (untuk Misa Besar) ─────────────────────────────────
function LatihanEditor({ eventId, weekly, legacyDate, legacyAlternative, onSaved }: {
  eventId: string; weekly: boolean; legacyDate?: string | null; legacyAlternative?: string | null; onSaved: () => void;
}) {
  const [rows,    setRows]    = useState<any[]>([]);
  const [loaded,  setLoaded]  = useState(false);
  const [saving,  setSaving]  = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [expected, setExpected] = useState<any[]>([]);

  function rememberSessions(data: any[]) {
    setExpected([...data].sort((a, b) => a.id.localeCompare(b.id)).map(row => ({
      id: row.id, tanggal: row.tanggal, jam: row.jam, lokasi: row.lokasi, catatan: row.catatan,
    })));
    setRows(data.map(row => ({ ...row, jam: row.jam?.replace('.', ':') || '' })));
  }

  React.useEffect(() => {
    if (!eventId) return;
    setLoaded(false);
    setLoadError(false);
    supabase.from('event_latihan')
      .select('id, tanggal, jam, lokasi, catatan')
      .eq('event_id', eventId)
      .order('tanggal')
      .then(({ data, error }: { data: any[] | null; error: any }) => {
        if (error) {
          setLoadError(true);
          setLoaded(true);
          toast.error('Gagal memuat sesi latihan: ' + error.message);
          return;
        }
        rememberSessions(data || []);
        setLoaded(true);
      });
  }, [eventId]);

  function addRow() {
    setRows(r => [...r, { _new: true, id: crypto.randomUUID(), tanggal: '', jam: '16:00', lokasi: '', catatan: '' }]);
  }

  function updateRow(id: string, field: string, val: string) {
    setRows(r => r.map(x => x.id === id ? { ...x, [field]: val } : x));
  }

  function removeRow(id: string) {
    setRows(r => r.filter(x => x.id !== id));
  }

  async function save() {
    if (rows.some(row => !row.tanggal || !row.jam)) {
      toast.error('Isi tanggal dan jam setiap sesi latihan.');
      return;
    }
    setSaving(true);
    const { data: result, error } = await supabase.rpc('save_training_sessions', {
      p_event_id: eventId,
      p_expected: expected,
      p_sessions: rows.map(row => ({
        id: row._new ? null : row.id, tanggal: row.tanggal, jam: row.jam,
        lokasi: row.lokasi || null, catatan: row.catatan || null,
      })),
    });
    if (error || !result?.ok) {
      setSaving(false);
      const message = result?.error === 'SESSION_HAS_ATTENDANCE'
        ? 'Sesi yang sudah memiliki presensi tidak dapat dihapus atau diubah tanggal dan jamnya.'
        : result?.error === 'STALE_SESSIONS'
          ? 'Sesi telah diubah pengurus lain. Tutup dan buka kembali jadwal sebelum menyimpan.'
        : result?.error === 'DUPLICATE_SESSION'
          ? 'Ada sesi dengan tanggal dan jam yang sama. Periksa kembali pilihan latihan.'
        : result?.error === 'TOO_FEW_SESSIONS'
          ? 'Jumlah sesi lebih sedikit dari minimum yang ditetapkan untuk acara yang sudah dipublikasikan.'
          : 'Gagal menyimpan sesi latihan: ' + (error?.message || result?.error || 'Coba lagi.');
      toast.error(message);
      return;
    }
    const { data, error: reloadError } = await supabase.from('event_latihan').select('id, tanggal, jam, lokasi, catatan').eq('event_id', eventId).order('tanggal').order('jam');
    if (reloadError) {
      toast.error('Sesi tersimpan, tetapi gagal memuat ulang. Tutup dan buka kembali jadwal.');
      setSaving(false);
      return;
    }
    rememberSessions(data || []);
    onSaved();
    setSaving(false);
    toast.success('Jadwal latihan disimpan!');
  }

  if (!loaded) return <div className="text-xs text-gray-400 py-2">Memuat sesi latihan…</div>;
  if (loadError) return <div role="alert" className="text-sm text-red-600">Sesi latihan gagal dimuat. Tutup dan buka kembali jadwal untuk mencoba lagi.</div>;

  return (
    <div className="border border-amber-200 bg-amber-50/60 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-amber-800 flex items-center gap-1.5">
          <CalendarDays size={14}/> Sesi Latihan
        </p>
        <button type="button" onClick={addRow} className="text-[11px] text-amber-700 hover:text-amber-900 flex items-center gap-0.5 font-medium">
          <Plus size={11}/> Tambah Sesi
        </button>
      </div>
      {weekly && <p className="text-xs text-amber-800">Anggota cukup hadir di satu sesi untuk acara ini.</p>}
      {rows.length === 0 && (
        <div className="text-xs text-gray-500">
          <p>Belum ada sesi. Klik Tambah Sesi dan lengkapi tanggal serta jam.</p>
          {legacyDate && <p>Jadwal sebelumnya: {legacyDate}{legacyAlternative ? ` dan ${legacyAlternative}` : ''}. Periksa jam setiap sesi sebelum menyimpan.</p>}
        </div>
      )}
      <div className="space-y-2">
        {rows.map((row, index) => (
          <div key={row.id} className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto] gap-2 items-center">
            <input type="date" aria-label={`Tanggal sesi ${index + 1}`} className="input text-xs" value={row.tanggal} onChange={e => updateRow(row.id, 'tanggal', e.target.value)} />
            <input type="time" aria-label={`Jam sesi ${index + 1}`} className="input text-xs w-full sm:w-24" value={row.jam} onChange={e => updateRow(row.id, 'jam', e.target.value)} />
            <input type="text" aria-label={`Lokasi sesi ${index + 1}`} className="input text-xs" placeholder="Lokasi (opsional)" value={row.lokasi || ''} onChange={e => updateRow(row.id, 'lokasi', e.target.value)} />
            <button type="button" aria-label={`Hapus sesi ${index + 1}`} onClick={() => removeRow(row.id)} className="text-red-400 hover:text-red-600"><Trash2 size={14}/></button>
          </div>
        ))}
      </div>
        <button type="button" onClick={save} disabled={saving} className="btn-primary btn-sm w-full gap-1 text-xs">
          <Check size={13}/> {saving ? 'Menyimpan…' : 'Simpan Sesi Latihan'}
        </button>
    </div>
  );
}

export function EditEventModal({ editEvent, setEditEvent, picOptions, loadEvents, saveEditEvent }: any) {
  if (!editEvent) return null;

  const [localPics, setLocalPics] = useState<any[]>(editEvent.event_pics || []);
  const [savingPics, setSavingPics] = useState(false);
  const [slots, setSlots] = useState<ParsedSlotSchedule[]>(() => massSlots(editEvent));
  const [slotsChanged, setSlotsChanged] = useState(false);

  const isMK    = editEvent.tipe_event === 'Misa_Khusus';
  const nSlots = massSlots(editEvent).length;
  const getSlotLabel = (slot: number) => slotLabel(slot, editEvent.tipe_event, editEvent.draft_note, editEvent.tanggal_tugas);

  async function handleSaveAll() {
    if (isMK && (!Number.isInteger(editEvent.min_sesi_latihan) || editEvent.min_sesi_latihan < 1)) {
      toast.error('Minimal sesi latihan harus berupa angka bulat minimal 1.');
      return;
    }
    setSavingPics(true);
    try {
      let fields;
      if (slotsChanged) {
        const highestOccupied = Math.max(0, ...(editEvent.assignments || []).map((a: any) => a.slot_number), ...localPics.map(p => p.slot));
        if (slots.length < highestOccupied) throw new Error('Pindahkan petugas dan PIC sebelum menghapus misa.');
        fields = {
          draft_note: [parseSlotScheduleUniversal(editEvent.draft_note).length ? '' : editEvent.draft_note, serializeMassSlots(slots)].filter(Boolean).join('\n'),
          jumlah_misa: slots.length,
          tanggal_tugas: [...slots.map(slot => slot.tanggal), ...(editEvent.tipe_event === 'Mingguan' ? [editEvent.tanggal_tugas] : [])].sort().pop(),
        };
      }
      // Save PICs first (before saveEditEvent unmounts modal via setEditEvent(null))
      const eventId = editEvent.id;
      const pics = localPics.filter(p => p.nama?.trim());
      const signature=(entries:any[])=>entries.map(p=>JSON.stringify([p.slot,p.urutan,p.account_id])).sort().join('|');
      if(signature(pics)!==signature(editEvent.event_pics || [])){
        if(pics.some(p=>!p.account_id))throw new Error('Pilih akun PIC untuk setiap jam.');
        const {error}=await supabase.rpc('assign_slot_pics',{
          p_event:eventId,p_rows:pics.map(({slot,urutan,account_id})=>({slot,urutan,account_id})),
        });
        if(error)throw error;
      }
      // Then save event fields + close modal
      await saveEditEvent(fields);
      toast.success('Disimpan!');
    } catch (e: any) {
      setSavingPics(false);
      toast.error('Gagal simpan: ' + e.message);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal-card max-w-2xl w-full p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <h3 className="font-bold text-lg text-gray-900 dark:text-white">Edit Jadwal Draft</h3>
          <button onClick={() => setEditEvent(null)} className="text-gray-400 dark:text-slate-400 hover:text-gray-600 dark:hover:text-slate-200"><X size={20}/></button>
        </div>
        <div className="space-y-4 mb-5">
          <div>
            <label className="label">Nama Perayaan</label>
            <input className="input" value={editEvent.perayaan||''}
              onChange={e=>setEditEvent((v:any)=>({...v, perayaan:e.target.value, nama_event:e.target.value.toUpperCase()}))}/>
          </div>
          {editEvent.is_draft && (
            <fieldset className="space-y-2">
              <legend className="label">Jadwal Misa</legend>
              <label className="label">
                Jumlah misa
                <select className="input" value={slots.length} onChange={e => {
                  const length = Number(e.target.value);
                  setSlots(Array.from({ length }, (_, i) => slots[i] || { slot: i + 1, tanggal: editEvent.tanggal_tugas, jam: '07.00' }));
                  setSlotsChanged(true);
                }}>
                  {[1, 2, 3, 4].map(count => <option key={count}>{count}</option>)}
                </select>
              </label>
              {slots.map((slot, index) => {
                const update = (patch: Partial<ParsedSlotSchedule>) => {
                  setSlots(values => values.map((entry, i) => i === index ? { ...entry, ...patch } : entry));
                  setSlotsChanged(true);
                };
                return <div key={slot.slot} className="grid gap-2 grid-cols-2 sm:grid-cols-3">
                  <label className="label">Tanggal Misa {slot.slot}
                    <input type="date" className="input" value={slot.tanggal} onChange={e => update({ tanggal: e.target.value })} />
                  </label>
                  <label className="label">Jam Misa {slot.slot}
                    <input type="time" className="input" value={slot.jam.replace('.', ':')} onChange={e => update({ jam: e.target.value })} />
                  </label>
                  <label className="label">Kuota Misa {slot.slot}
                    <input type="number" min="1" max="30" className="input" value={slot.quota ?? editEvent.jumlah_petugas ?? 8}
                      onChange={e => update({ quota: Number(e.target.value) })} />
                  </label>
                </div>;
              })}
            </fieldset>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Warna Liturgi</label>
              <select className="input" value={editEvent.warna_liturgi||'Hijau'}
                onChange={e=>setEditEvent((v:any)=>({...v, warna_liturgi:e.target.value}))}>
                {WARNA_OPTIONS.map(w=><option key={w}>{w}</option>)}
              </select>
            </div>
          </div>
          <div className={`p-3 rounded-xl border-2 cursor-pointer transition-all ${editEvent.is_misa_besar ? 'border-brand-800 dark:border-amber-500 bg-brand-50 dark:bg-slate-800/80' : 'border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-800/50'}`}
            onClick={()=>setEditEvent((v:any)=>({...v, is_misa_besar: !v.is_misa_besar}))}>
            <div className="flex items-center gap-3">
              <input type="checkbox" checked={!!editEvent.is_misa_besar} readOnly className="w-4 h-4 accent-brand-800"/>
              <div>
                <p className="text-sm font-semibold text-gray-800 dark:text-slate-100">🎓 Misa Besar</p>
                <p className="text-xs text-gray-500 dark:text-slate-400">Aktifkan kehadiran latihan wajib + scan latihan</p>
              </div>
            </div>
          </div>
          {isMK && <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!editEvent.tanpa_latihan}
              onChange={e => setEditEvent((v: any) => ({ ...v, tanpa_latihan: !e.target.checked }))} />
            Acara ini memiliki latihan
          </label>}

          {/* Sesi latihan dapat dijadwalkan jauh sebelum acara. */}
          {!editEvent.tanpa_latihan && (isMK || editEvent.tipe_event === 'Mingguan' || editEvent.is_misa_besar) && (
            <LatihanEditor eventId={editEvent.id} weekly={editEvent.tipe_event === 'Mingguan'}
              legacyDate={editEvent.tanggal_latihan} legacyAlternative={editEvent.latihan_hari_alt} onSaved={loadEvents} />
          )}
          {isMK && !editEvent.tanpa_latihan && (
            <div>
              <label className="label" htmlFor="edit-min-sesi-latihan">Minimal sesi latihan yang harus dihadiri</label>
              <input id="edit-min-sesi-latihan" type="number" min="1" step="1" className="input"
                value={editEvent.min_sesi_latihan ?? 1}
                onChange={e=>setEditEvent((v:any)=>({...v, min_sesi_latihan: Number(e.target.value)}))}/>
            </div>
          )}
        </div>
        <div className="mb-5">
          <h4 className="font-semibold text-gray-700 dark:text-slate-300 mb-3 flex items-center gap-2 text-sm">
            <UserCheck size={15} className="text-brand-800 dark:text-amber-400"/> PIC per Slot
          </h4>
          <div className="space-y-3">
            {Array.from({ length: nSlots }, (_, i) => i + 1).map(slot => (
              <PicSlotEditor
                key={slot}
                slot={slot}
                slotLabel={getSlotLabel(slot)}
                pics={localPics}
                setPics={setLocalPics}
                picOptions={picOptions}
              />
            ))}
          </div>
        </div>
        {!parseSlotScheduleUniversal(editEvent.draft_note).length && (
          <div className="mb-5">
            <label className="label" htmlFor="draft-note">Catatan Draft</label>
            <textarea id="draft-note" className="input h-16 resize-none" value={editEvent.draft_note || ''}
              onChange={e => setEditEvent((v: any) => ({ ...v, draft_note: e.target.value }))} />
          </div>
        )}
        <EditPetugasSection ev={editEvent} onSaved={()=>{setEditEvent(null);loadEvents();}}/>
        <div className="flex gap-2 mt-4">
          <button onClick={handleSaveAll} disabled={savingPics} className="btn-primary flex-1 gap-2">
            <Check size={16}/> {savingPics ? 'Menyimpan…' : 'Simpan'}
          </button>
          <button onClick={()=>setEditEvent(null)} className="btn-secondary">Batal</button>
        </div>
      </div>
    </div>
  );
}

export function DeleteEventModal({ deleteConf, setDeleteConf, deleteEvent }: any) {
  if (!deleteConf) return null;
  return (
    <div className="modal-overlay">
      <div className="modal-card max-w-sm w-full p-6">
        <div className="flex items-center gap-3 mb-3"><AlertTriangle size={24} className="text-red-500"/><h3 className="font-bold text-lg text-gray-900 dark:text-white">Hapus Jadwal?</h3></div>
        <p className="text-sm text-gray-600 dark:text-slate-300 mb-1"><strong>"{deleteConf.perayaan||deleteConf.nama_event}"</strong><br/>{formatDate(deleteConf.tanggal_tugas,'dd MMM yyyy')}</p>
        <p className="text-xs text-red-500 dark:text-red-400 mb-4">⚠️ {deleteConf.assignments?.length||0} petugas ikut terhapus. Tidak bisa dibatalkan.</p>
        <div className="flex gap-2">
          <button onClick={()=>deleteEvent(deleteConf)} className="btn-danger flex-1">Hapus</button>
          <button onClick={()=>setDeleteConf(null)} className="btn-secondary">Batal</button>
        </div>
      </div>
    </div>
  );
}
