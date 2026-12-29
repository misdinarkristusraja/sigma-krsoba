import {ActionPanel} from '../components/ActionPanel';
import {usePreviewUX} from '../components/PreviewUX';
import DutyRoster from './DutyRoster';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase as client } from '../lib/supabase';
import { massSlots, serializeMassSlots } from '../lib/swapUtils';

const supabase = client as any;
type Session = { id: string | null; tanggal: string; jam: string; lokasi: string | null; catatan: string | null; mandatory: boolean; shared_code: string | null };
type Person = { id: string; nama_panggilan: string; eligible: boolean };
type Event = {
  id: string; name: string; series: string | null; seriesId: string | null; seriesType: string | null; date: string; schedule: string | null;
  draft: boolean; version: string; quota: number; minSessions: number; picId: string | null;
  picName: string | null; sessions: Session[]; users: { id: string; name: string }[];
};
type Work = { organizer: boolean; events: Event[] };

function EventEditor({ event, organizer, reload }: { event: Event; organizer: boolean; reload: () => Promise<void> }) {
  const slot = massSlots({ tanggal_tugas: event.date, draft_note: event.schedule, tipe_event: 'Misa_Khusus', jumlah_misa: 1 })[0];
  const [date, setDate] = useState(slot.tanggal);
  const [time, setTime] = useState(slot.jam.replace('.', ':'));
  const [pic, setPic] = useState(event.picId || '');
  const [roster, setRoster] = useState(event.users);
  const [sessions, setSessions] = useState(event.sessions);
  const [people, setPeople] = useState<Person[]>([]);
  const [selection,setSelection]=useState<Person[]|null>(null);
  const [query,setQuery]=useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const draftChanged = date !== slot.tanggal || time !== slot.jam.replace('.', ':')
    || pic !== (event.picId || '') || roster.length !== event.users.length
    || roster.some((member, index) => member.id !== event.users[index]?.id);
  const sessionsChanged = JSON.stringify(sessions) !== JSON.stringify(event.sessions);

  useEffect(() => {
    if (!event.draft) return;
    let ignore = false;
    void supabase.rpc('major_mass_people', { p_event: event.id }).then(({ data, error }: any) => {
      if (ignore) return;
      if (error) setNote(error.message);
      else setPeople(data || []);
    });
    return () => { ignore = true; };
  }, [event.draft, event.id]);

  async function save(action: 'sessions' | 'draft' | 'publish') {
    setSaving(true);
    setNote('');
    try {
      if (action === 'sessions') {
        const { data, error } = await supabase.rpc('save_training_sessions', {
          p_event_id: event.id, p_expected: event.sessions, p_sessions: sessions,
        });
        if (error) throw error;
        if (!data?.ok) {
          const errors: Record<string, string> = {
            SESSION_HAS_ATTENDANCE: 'Sesi yang sudah dipresensi tidak bisa dihapus atau dipindah.',
            STALE_SESSIONS: 'Sesi sudah berubah. Muat ulang dashboard.',
            INVALID_SESSION: 'Periksa tanggal dan jam WIB setiap sesi.',
            TOO_FEW_SESSIONS: 'Jumlah sesi kurang dari batas minimal.',
            DUPLICATE_SESSION: 'Ada dua sesi dengan tanggal dan jam yang sama.',
          };
          throw new Error(errors[data?.error] || 'Sesi gagal disimpan.');
        }
      } else if (action === 'publish' && event.seriesType === 'pekan_suci') {
        const { error } = await supabase.rpc('publish_major_mass_series', { p_series: event.seriesId });
        if (error) throw error;
      } else {
        const { error } = await supabase.rpc('update_major_mass_draft', {
          p_event: event.id, p_version: event.version, p_date: date,
          p_schedule: serializeMassSlots([{ slot: 1, tanggal: date, jam: time }]),
          p_users: roster.map(member => member.id), p_pic: organizer ? pic || null : null,
          p_publish: action === 'publish',
        });
        if (error) throw error;
      }
      await reload();
    } catch (error) {
      setNote((error as Error).message || 'Perubahan gagal disimpan.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="text-lg font-bold">{event.name}</h2>
        <p className="text-sm text-gray-600 dark:text-slate-300">{event.series ? event.series + ' · ' : ''}{event.draft ? 'Draft' : 'Terbit'} · {date} · {time} WIB</p>
        <p className="text-sm">PIC: {event.picName || 'Belum ditetapkan'} · {roster.length}/{event.quota} petugas</p>
      </div>
      {event.draft && (
        <fieldset className="space-y-3" disabled={saving || sessionsChanged}>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm">Tanggal misa<input className="input" type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
            <label className="text-sm">Jam misa WIB<input className="input" type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
            {organizer && <label className="text-sm">Akun PIC
              <select className="input" value={pic} onChange={e => setPic(e.target.value)}>
                <option value="">Belum ditetapkan</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.nama_panggilan}</option>)}
              </select>
            </label>}
          </div>
          <ul className="flex flex-wrap gap-2">
            {roster.map(member => <li key={member.id} className="rounded-lg bg-brand-50 px-3 py-1 text-sm text-brand-800">
              {member.name} <button type="button" aria-label={'Hapus ' + member.name} onClick={() => setRoster(list => list.filter(item => item.id !== member.id))}>×</button>
            </li>)}
          </ul>
          <button className="btn-outline" disabled={saving || roster.length>=event.quota} onClick={()=>{setQuery('');setSelection([])}}>Pilih beberapa petugas</button>
          {selection && <ActionPanel title="Tambah petugas" close={()=>setSelection(null)}>
            <input className="input" value={query} aria-label="Cari nama petugas" placeholder="Cari nama" onChange={e=>setQuery(e.target.value)}/>
            <div className="max-h-[42vh] overflow-y-auto">
              {people.filter(p=>p.eligible && !roster.some(m=>m.id===p.id) && p.nama_panggilan.toLowerCase().includes(query.trim().toLowerCase())).map(p=>{
                const checked=selection.some(m=>m.id===p.id);
                return <label className="flex gap-3 items-center min-h-11" key={p.id}>
                  <input type="checkbox" checked={checked} disabled={!checked && selection.length+roster.length>=event.quota}
                    onChange={()=>setSelection(checked?selection.filter(m=>m.id!==p.id):[...selection,p])}/>{p.nama_panggilan}
                </label>
              })}
            </div>
            <button className="btn-primary w-full" disabled={!selection.length || selection.length+roster.length>event.quota}
              onClick={()=>{setRoster([...roster,...selection.map(p=>({id:p.id,name:p.nama_panggilan}))]);setSelection(null)}}>
              Tambahkan {selection.length} petugas · {event.quota-roster.length} posisi kosong
            </button>
          </ActionPanel>}
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" disabled={saving} onClick={() => void save('draft')}>Simpan draft misa</button>
            {organizer && <button className="btn-primary" disabled={saving || draftChanged} onClick={() => void save('publish')}>{event.seriesType === 'pekan_suci' ? 'Terbitkan rangkaian' : 'Terbitkan perayaan'}</button>}
            {draftChanged && <button className="btn-secondary" onClick={() => {
              setDate(slot.tanggal); setTime(slot.jam.replace('.', ':')); setRoster(event.users); setPic(event.picId || '');
            }}>Batalkan perubahan misa</button>}
          </div>
        </fieldset>
      )}
      {draftChanged && <p role="status">Simpan perubahan misa sebelum mengatur latihan atau menerbitkan jadwal.</p>}
      {sessionsChanged && <p role="status">Simpan perubahan latihan sebelum mengubah jadwal misa.</p>}
      <fieldset className="space-y-3 border-t pt-4" disabled={saving || draftChanged}>
        <h3 className="font-semibold">Sesi latihan · minimal {event.minSessions} sesi</h3>
        {event.seriesId && <p className="text-sm">Untuk gladi gabungan, pakai kode yang sama pada sesi dengan tanggal dan jam yang sama di setiap perayaan terkait.</p>}
        {sessions.map((session, index) => {
          const change = (patch: Partial<Session>) => setSessions(list => list.map((row, i) => i === index ? { ...row, ...patch } : row));
          return <div key={session.id || 'new-' + index} className="grid gap-2 sm:grid-cols-4">
            <input aria-label="Tanggal sesi" className="input" type="date" value={session.tanggal} onChange={e => change({ tanggal: e.target.value })} />
            <input aria-label="Jam sesi WIB" className="input" type="time" value={session.jam.replace('.', ':')} onChange={e => change({ jam: e.target.value })} />
            <input aria-label="Lokasi sesi" className="input" placeholder="Lokasi" value={session.lokasi || ''} onChange={e => change({ lokasi: e.target.value || null })} />
            <input aria-label="Catatan sesi" className="input" placeholder="Catatan" value={session.catatan || ''} onChange={e => change({ catatan: e.target.value || null })} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={session.mandatory} onChange={e => change({ mandatory: e.target.checked })} /> Sesi wajib</label>
            {event.seriesId && <input aria-label="Kode gladi gabungan" className="input" placeholder="Kode gladi gabungan" value={session.shared_code || ''} onChange={e => change({ shared_code: e.target.value.toLowerCase() || null })} />}
            <button type="button" className="btn-secondary" onClick={() => setSessions(list => list.filter((_, i) => i !== index))}>Hapus sesi</button>
          </div>;
        })}
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" onClick={() => setSessions(list => [...list, { id: null, tanggal: '', jam: '', lokasi: null, catatan: null, mandatory: false, shared_code: null }])}>Tambah sesi</button>
          <button className="btn-primary" disabled={saving} onClick={() => void save('sessions')}>Simpan sesi latihan</button>
          {sessionsChanged && <button className="btn-secondary" onClick={() => setSessions(event.sessions)}>Batalkan perubahan latihan</button>}
          {!event.draft && <Link className="btn-secondary" to={'/scan-latihan?event=' + event.id}>Buka Presensi Latihan</Link>}
        </div>
      </fieldset>
      {note && <p role="alert" className="text-sm text-red-600">{note}</p>}
    </section>
  );
}

export default function MajorMassPicPage() {
  const simple=usePreviewUX();
  const [work, setWork] = useState<Work>();
  const [error, setError] = useState('');
  const [params, setParams] = useSearchParams();
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('list_major_mass_work');
    if (error) { setError(error.message); return; }
    setError('');
    setWork(data);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const selected = params.get('event') || work?.events[0]?.id || '';
  const event = work?.events.find(item => item.id === selected);
  return <div className="space-y-4">
    <h1 className="page-title">Dashboard PIC Misa Besar</h1>
    {!simple && !!work?.events.length && <DutyRoster revision={0}/> }
    {error && <p role="alert">{error} <button className="btn-secondary" onClick={() => void load()}>Muat ulang</button></p>}
    {!work && !error && <p>Memuat jadwal…</p>}
    {work && !work.events.length && <p>Belum ada perayaan yang dapat Anda kelola.</p>}
    {!!work?.events.length && <label className="block text-sm">Perayaan
      <select className="input" value={event?.id || ''} onChange={e => setParams({ event: e.target.value }, { replace: true })}>
        {!event && <option disabled value="">Perayaan tidak tersedia. Pilih perayaan lain.</option>}
        {work.events.map(item => <option key={item.id} value={item.id}>{item.date} · {item.name}{item.draft ? ' (Draft)' : ''}</option>)}
      </select>
    </label>}
    {simple && event && !event.draft && <DutyRoster key={event.id} revision={0} eventId={event.id}/>}
    {event && <EventEditor key={event.id + ':' + event.version} event={event} organizer={work!.organizer} reload={load} />}
  </div>;
}
