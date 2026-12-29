import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { formatWIB } from '../lib/utils';
import toast from 'react-hot-toast';

const db = supabase as any;
type Slot = { event_id:string; slot:number; name:string; starts_at:string };
const labels = { present:'Hadir', absent:'Absen terkonfirmasi', excused:'Izin', unknown:'Belum diketahui', pending:'Perlu diperiksa', replaced:'Dialihkan' };
type Person = { id:string; name:string; ordinal:number; state:keyof typeof labels };

export default function DutyRoster({ revision }: { revision:number }) {
  const [slots,setSlots] = useState<Slot[]>([]);
  const [key,setKey] = useState('');
  const [list,setList] = useState<Person[]>([]);
  const [busy,setBusy] = useState(false);
  const [version,setVersion] = useState(0);
  const slot = slots.find(s => s.event_id + '/' + s.slot === key);
  useEffect(() => {
    let live = true;
    db.rpc('pic_slots').then(({ data,error }:any) => {
      if (!live) return;
      if (error) toast.error(error.message);
      setSlots(data || []);
    });
    return () => { live=false; };
  }, [revision]);
  useEffect(() => {
    setList([]);
    if (!slot) return;
    let live = true;
    db.rpc('duty_roster',{p_event:slot.event_id,p_slot:slot.slot}).then(({data,error}:any) => {
      if (!live) return;
      if (error) toast.error(error.message);
      setList(data || []);
    });
    return () => { live=false; };
  }, [slot,version]);
  async function decide(row:Person, decision:string) {
    const reason = window.prompt(row.name + ' · ' + labels[decision as keyof typeof labels] + ' — alasan pemeriksaan PIC');
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      const {error} = await db.rpc('confirm_duty',{p_id:row.id,p_decision:decision,p_reason:reason.trim()});
      if (error) toast.error(error.message);
      else toast.success('Keputusan tersimpan');
      setVersion(n => n+1);
    } finally { setBusy(false); }
  }
  return <section className="card space-y-3">
    <h2 className="font-semibold">Pemeriksaan PIC per jam misa</h2>
    {!slots.length && <p className="text-sm">Belum ada jam misa terbit yang terhubung ke akun ini. Minta administrator memeriksa pilihan PIC dan waktu misa.</p>}
    <select className="input" aria-label="Jadwal PIC"  value={key} disabled={busy} onChange={e=>setKey(e.target.value)}>
      <option value="">Pilih jadwal PIC</option>
      {slots.map(s=><option key={s.event_id+'/'+s.slot} value={s.event_id+'/'+s.slot}>{formatWIB(s.starts_at,'dd MMM yyyy HH:mm')} WIB · {s.name} · Misa {s.slot}</option>)}
    </select>
    {slot && <p className="text-sm">Hadir {list.filter(p=>p.state==='present').length} dari {list.length} posisi. Periksa setiap posisi sebelum penutupan pukul 23.59 WIB. Catat kehadiran di halaman Scan.</p>}
    {list.map(row=><div key={row.id} className="flex flex-wrap gap-3 border-t py-2 items-center">
      <span className="flex-1">{row.ordinal}. {row.name} · {labels[row.state]}</span>
      {['unknown','absent','excused'].includes(row.state) && <select className="input w-auto" disabled={busy} aria-label={'Keputusan '+row.name}
        value={row.state} onChange={e=>void decide(row,e.target.value)}>
        <option value="unknown">Belum diketahui</option><option value="excused">Izin</option><option value="absent">Absen terkonfirmasi</option>
      </select>}
    </div>)}
  </section>;
}
