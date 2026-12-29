import {usePreviewUX} from '../components/PreviewUX';
import {singleCurrentSlot} from '../lib/previewUX';
import {parseReplacements} from '../lib/replacementList';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { formatWIB } from '../lib/utils';
import toast from 'react-hot-toast';

const db = supabase as any;
type Slot = { event_id:string; slot:number; name:string; starts_at:string };
const labels = { present:'Hadir', absent:'Absen terkonfirmasi', excused:'Izin', unknown:'Belum diketahui', pending:'Perlu diperiksa', replaced:'Dialihkan' };
type Person = { id:string; name:string; ordinal:number; state:keyof typeof labels };

export default function DutyRoster({revision,eventId,onScope}:{
  revision:number;eventId?:string;onScope?:(key:string)=>void;
}) {
  const simple=usePreviewUX();
  const [directory,setDirectory] = useState<{revision:number; slots:Slot[]|null}>();
  const ready=directory?.revision===revision;
  const slots=ready ? directory?.slots ?? [] : [];
  const [key,setKey] = useState<string>();
  const [result,setResult] = useState<{slot:Slot;version:number;people:Person[]|null}>();
  const [busy,setBusy] = useState(false);
  const [suggestions,setSuggestions]=useState<ReturnType<typeof parseReplacements>|null>(null);
  const [version,setVersion] = useState(0);
  const slot = slots.find(s => s.event_id + '/' + s.slot === key);
  const current=result && result.slot===slot && result.version===version ? result : undefined;
  const list=current?.people ?? [];
  useEffect(() => {
    let live = true;
    db.rpc('pic_slots').then(({ data,error }:any) => {
      if (!live) return;
      const choices:Slot[]=(data||[]).filter((s:Slot)=>!eventId || s.event_id===eventId);
      setDirectory({revision,slots:error ? null : choices});
      if(simple && !error){
        const active=eventId && choices.length===1 ? choices[0] : singleCurrentSlot(choices,Date.now());
        const initial=active ? active.event_id+'/'+active.slot : '';
        setKey(previous=>previous===undefined ? initial :
          choices.some(s=>s.event_id+'/'+s.slot===previous) ? previous : '');
      }
    });
    return () => { live=false; };
  }, [revision,eventId,simple]);
  useEffect(()=>{ if(ready && key!==undefined && simple)onScope?.(key); },[ready,key,simple,onScope]);
  useEffect(() => {
    setResult(undefined);
    if (!slot) return;
    let live = true;
    db.rpc('duty_roster',{p_event:slot.event_id,p_slot:slot.slot}).then(({data,error}:any) => {
      if (!live) return;
      setResult({slot,version,people:error ? null : data});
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
  const present=list.filter(p=>p.state==='present').length;
  const unresolved=list.filter(p=>p.state==='pending'||p.state==='unknown').length;
  return <section className="card space-y-3">
    <h2 className="font-semibold">Pemeriksaan PIC per jam misa</h2>
    {!ready && <p role="status">Memuat jadwal PIC…</p>}
    {ready && !directory?.slots && <p role="alert">Gagal memuat jadwal PIC. Muat ulang halaman.</p>}
    {ready && directory?.slots && !slots.length && <p className="text-sm">Belum ada jam misa terbit yang terhubung ke akun ini. Minta administrator memeriksa pilihan PIC dan waktu misa.</p>}
    {(!simple || !eventId || slots.length>1) && <select className="input" aria-label="Jadwal PIC"  value={slot ? key : ''} disabled={busy || !slots.length} onChange={e=>{setSuggestions(null);setKey(e.target.value);}}>
      <option value="">{simple && onScope?'Semua riwayat · pilih jam untuk memeriksa':'Pilih jadwal PIC'}</option>
      {slots.map(s=><option key={s.event_id+'/'+s.slot} value={s.event_id+'/'+s.slot}>{formatWIB(s.starts_at,'dd MMM yyyy HH:mm')} WIB · {s.name} · Misa {s.slot}</option>)}
    </select>}
    {simple && slot && <p className="text-sm font-semibold">{slot.name} · Misa {slot.slot} · {formatWIB(slot.starts_at,'dd MMM yyyy HH:mm')} WIB</p>}
    {slot && !current && <p role="status">Memuat daftar petugas…</p>}
    {slot && current && !current.people && <p role="alert">Daftar gagal dimuat. <button onClick={()=>setVersion(v=>v+1)}>Coba lagi</button></p>}
    {slot && current?.people && !list.length && <p>Belum ada petugas pada jam ini.</p>}
    {simple && slot && list.length>0 && <div className="rounded-xl bg-brand-50 dark:bg-slate-800 p-4 space-y-2">
      <div className="flex justify-between flex-wrap gap-2 text-sm"><strong>{present} dari {list.length} hadir</strong><span>{unresolved ? unresolved+' perlu diperiksa':'Semua posisi diperiksa'}</span></div>
      <progress aria-label="Jumlah petugas hadir" className="w-full h-2 accent-amber-600" value={present} max={list.length}/>
      <p className="text-xs text-slate-600 dark:text-slate-300">Penutupan pukul 23.59 WIB. Biarkan status belum diketahui jika bukti belum cukup.</p>
    </div>}
    {!simple && slot && list.length>0 && <p className="text-sm">Hadir {list.filter(p=>p.state==='present').length} dari {list.length} posisi. Periksa setiap posisi sebelum penutupan pukul 23.59 WIB. Catat kehadiran di halaman Scan.</p>}
    {slot && list.length>0 && <details key={key} className="rounded-lg border p-3">
      <summary className="cursor-pointer font-semibold">Periksa daftar pengganti</summary>
      <p className="text-sm my-2">Tempel daftar untuk tanggal yang dipilih. Periksa tanggal dan identitas secara manual. Usulan tidak mengubah jadwal atau presensi.</p>
      <form onSubmit={e=>{
        e.preventDefault();
        const field=e.currentTarget.elements.namedItem('notice') as HTMLTextAreaElement;
        setSuggestions(parseReplacements(field.value,slot.starts_at,list.map(p=>p.name)));
        field.value='';
      }}>
        <textarea className="input" name="notice" maxLength={16000} required autoComplete="off" aria-label="Daftar pengganti"
          placeholder={'Misa Minggu pagi jam 8\nNama petugas / Nama pengganti'}/>
        <button type="submit" className="btn-outline my-2">Periksa di perangkat ini</button>
      </form>
      {suggestions && !suggestions.length && <p>Tidak ada pasangan yang cocok dengan hari dan jam ini.</p>}
      {suggestions?.map(({from,to,check})=><p key={from+'/'+to}>{from} → {to} · {check}</p>)}
      {suggestions && <button className="btn-ghost" onClick={()=>setSuggestions(null)}>Bersihkan</button>}
    </details>}
    {[...list].sort((a,b)=>simple ? Number(['pending','unknown'].includes(b.state))-Number(['pending','unknown'].includes(a.state)) : 0).map(row=><div key={row.id} className="flex flex-wrap gap-3 border-t py-2 items-center">
      <span className="flex-1">{row.ordinal}. {row.name} · {labels[row.state]}</span>
      {['unknown','absent','excused'].includes(row.state) && <select className="input w-auto" disabled={busy} aria-label={'Keputusan '+row.name}
        value={row.state} onChange={e=>void decide(row,e.target.value)}>
        <option value="unknown">Belum diketahui</option><option value="excused">Izin</option><option value="absent">Absen terkonfirmasi</option>
      </select>}
    </div>)}
  </section>;
}
