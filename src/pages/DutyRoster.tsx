import {jakartaLocalToISO} from '../lib/jakartaDate';
import {ActionPanel} from '../components/ActionPanel';
import {CalendarDays, ChevronRight, Users} from 'lucide-react';
import {usePreviewUX} from '../components/PreviewUX';
import {singleCurrentSlot} from '../lib/previewUX';
import {parseReplacements} from '../lib/replacementList';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { formatWIB } from '../lib/utils';
import toast from 'react-hot-toast';

const db = supabase as any;
type Slot = { event_id:string; slot:number; name:string; starts_at:string };
const slotText=(s:Slot)=>s.name+' Misa '+s.slot+' '+formatWIB(s.starts_at,'dd MMM yyyy HH:mm');
const labels = { present:'Hadir', absent:'Absen terkonfirmasi', excused:'Izin', unknown:'Belum diketahui', pending:'Perlu diperiksa', replaced:'Dialihkan' };
type Person = { id:string; name:string; ordinal:number; state:keyof typeof labels };

export default function DutyRoster({revision,eventId,onScope,attendance=false}:{attendance?:boolean;
  revision:number;eventId?:string;onScope?:(key:string)=>void;
}) {
  const simple=usePreviewUX();
  const [panel,setPanel]=useState<'slots'|'replace'|Person|null>(null);
  const [query,setQuery]=useState('');
  const [decision,setDecision]=useState('');
  const [reason,setReason]=useState('');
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
  async function decide(row:Person, decision:string, note?:string) {
    const reason = note ?? window.prompt(row.name + ' · ' + labels[decision as keyof typeof labels] + ' — alasan pemeriksaan PIC');
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      const {error} = await db.rpc('confirm_duty',{p_id:row.id,p_decision:decision,p_reason:reason.trim()});
      if (error) toast.error(error.message);
      else { toast.success('Keputusan tersimpan'); setPanel(null); setVersion(n => n+1); }
    } finally { setBusy(false); }
  }
  const present=list.filter(p=>p.state==='present').length;
  const unresolved=list.filter(p=>p.state==='pending'||p.state==='unknown').length;
  return <section className="card space-y-3">
    {simple ? <div className="flex flex-wrap items-center gap-3 justify-between">
      <div>
        <h2 className="font-bold text-lg">{slot?.name || (attendance?'Daftar petugas':'Pemeriksaan PIC')}</h2>
        {slot && <p className="text-sm mt-1 text-slate-600 dark:text-slate-300">Misa {slot.slot} · {formatWIB(slot.starts_at,'dd MMM yyyy · HH:mm')} WIB</p>}
      </div>
      {slots.length>0 && (!slot || onScope || slots.length>1) &&
        <button disabled={busy} onClick={()=>{setQuery('');setPanel('slots')}} className="btn-outline btn-sm gap-2"><CalendarDays size={16}/>{slot?'Ganti jadwal':'Pilih jadwal'}</button>}
    </div> : <h2 className="font-semibold">Pemeriksaan PIC per jam misa</h2>}
    {panel==='slots' && <ActionPanel title="Jadwal PIC" close={()=>setPanel(null)}>
      {slots.length>5 && <input className="input" aria-label="Cari jadwal" placeholder="Cari tanggal, misa atau jam" value={query} onChange={e=>setQuery(e.target.value)}/>}
      {onScope && !attendance && <button className="btn-outline w-full" onClick={()=>{setKey('');setPanel(null);setSuggestions(null)}}>Semua riwayat presensi</button>}
      <div className="divide-y divide-slate-200 dark:divide-slate-700">
        {slots.filter(s=>slotText(s).toLowerCase().includes(query.trim().toLowerCase())).map(s=>{
          const id=s.event_id+'/'+s.slot;
          return <button key={id} aria-pressed={id===key} className="block text-left w-full p-3 rounded-lg hover:bg-slate-500/10 aria-pressed:bg-amber-500/15"
            onClick={()=>{setKey(id);setPanel(null);setSuggestions(null)}}>
            <strong className="text-sm">{s.name}</strong><span className="block text-sm">Misa {s.slot} · {formatWIB(s.starts_at,'dd MMM yyyy · HH:mm')} WIB</span>
          </button>
        })}
        {!slots.some(s=>slotText(s).toLowerCase().includes(query.trim().toLowerCase())) && <p>Jadwal tidak ditemukan.</p>}
      </div>
    </ActionPanel>}
    {!ready && <p role="status">Memuat jadwal PIC…</p>}
    {ready && !directory?.slots && <p role="alert">Gagal memuat jadwal PIC. Muat ulang halaman.</p>}
    {ready && directory?.slots && !slots.length && <p className="text-sm">Belum ada jam misa terbit yang terhubung ke akun ini. Minta administrator memeriksa pilihan PIC dan waktu misa.</p>}
    {!simple && <select className="input" aria-label="Jadwal PIC"  value={slot ? key : ''} disabled={busy || !slots.length} onChange={e=>{setSuggestions(null);setKey(e.target.value);}}>
      <option value="">{simple && onScope?'Semua riwayat · pilih jam untuk memeriksa':'Pilih jadwal PIC'}</option>
      {slots.map(s=><option key={s.event_id+'/'+s.slot} value={s.event_id+'/'+s.slot}>{formatWIB(s.starts_at,'dd MMM yyyy HH:mm')} WIB · {s.name} · Misa {s.slot}</option>)}
    </select>}
    {slot && !current && <p role="status">Memuat daftar petugas…</p>}
    {slot && current && !current.people && <p role="alert">Daftar gagal dimuat. <button onClick={()=>setVersion(v=>v+1)}>Coba lagi</button></p>}
    {slot && current?.people && !list.length && <p>Belum ada petugas pada jam ini.</p>}
    {simple && slot && list.length>0 && <div className="py-3 space-y-2">
      <div className="flex justify-between flex-wrap gap-2 text-sm"><strong>{present} dari {list.length} hadir</strong><span>{unresolved ? unresolved+' perlu diperiksa':'Semua posisi diperiksa'}</span></div>
      <div role="progressbar" aria-label="Jumlah petugas hadir" aria-valuenow={present} aria-valuemax={list.length} className="h-1.5 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-700">
        <div className="bg-emerald-500 h-full rounded-full" style={{width:100*present/list.length+'%'}}/>
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300">Penutupan pukul 23.59 WIB. {attendance?'Catat hanya petugas yang hadir.':'Biarkan status belum diketahui jika bukti belum cukup.'}</p>
    </div>}
    {!simple && slot && list.length>0 && <p className="text-sm">Hadir {list.filter(p=>p.state==='present').length} dari {list.length} posisi. Periksa setiap posisi sebelum penutupan pukul 23.59 WIB. Catat kehadiran di halaman Scan.</p>}
    {!attendance && slot && list.length>0 && <ReplacementPanel key={key} simple={simple} open={panel==='replace'} toggle={open=>setPanel(open?'replace':null)}>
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
    </ReplacementPanel>}
    {[...list].sort((a,b)=>simple ? Number(['pending','unknown'].includes(b.state))-Number(['pending','unknown'].includes(a.state)) : 0).map(row=>simple ? <div key={row.id} className="border-t border-slate-200 dark:border-slate-700 flex gap-3 py-2 items-center text-sm">
      <span className="text-slate-500 dark:text-slate-400 w-5 text-center">{row.ordinal}</span>
      <span className="flex-1 font-medium break-words min-w-0">{row.name}</span>
      {attendance && row.state==='unknown' ?
        <button className="btn-outline min-h-11" aria-label={'Catat hadir '+row.name} onClick={()=>setPanel(row)}>Catat hadir</button>
        : !attendance && ['unknown','absent','excused'].includes(row.state) ?
        <button disabled={busy} className="min-h-11 flex items-center gap-1 text-amber-800 dark:text-amber-300 hover:underline"
          aria-label={row.name+' · '+labels[row.state]+' · Ubah status'}
          onClick={()=>{setPanel(row);setDecision(row.state);setReason('')}}>{labels[row.state]}<ChevronRight size={16}/></button>
        : <span className={row.state==='present'?'text-emerald-700 dark:text-emerald-400':'text-slate-500 dark:text-slate-300'}>{labels[row.state]}</span>}
    </div> : <div key={row.id} className="flex flex-wrap gap-3 border-t py-2 items-center">
      <span className="flex-1">{row.ordinal}. {row.name} · {labels[row.state]}</span>
      {['unknown','absent','excused'].includes(row.state) && <select className="input w-auto" disabled={busy} aria-label={'Keputusan '+row.name}
        value={row.state} onChange={e=>void decide(row,e.target.value)}>
        <option value="unknown">Belum diketahui</option><option value="excused">Izin</option><option value="absent">Absen terkonfirmasi</option>
      </select>}
    </div>)}
    {attendance && panel && typeof panel==='object' && slot && list.includes(panel) &&
      <RosterEntry key={panel.id} row={panel} slot={slot} close={()=>setPanel(null)}
        refresh={()=>{setPanel(null);setVersion(v=>v+1)}}/>}
    {!attendance && panel && typeof panel==='object' && slot && list.includes(panel) && <ActionPanel title={panel.name} close={()=>setPanel(null)}>
      <p className="text-sm">{slotText(slot)} WIB</p>
      {(['unknown','excused','absent'] as const).map(value=><label key={value} className="flex gap-3 items-center cursor-pointer py-2">
        <input type="radio" name="decision" checked={decision===value} onChange={()=>setDecision(value)}/>{labels[value]}
      </label>)}
      <textarea className="input" aria-label="Alasan pemeriksaan PIC" placeholder="Alasan pemeriksaan PIC" value={reason} onChange={e=>setReason(e.target.value)}/>
      <button className="btn-primary w-full" disabled={busy || !reason.trim() || decision===panel.state} onClick={()=>void decide(panel,decision,reason)}>Simpan keputusan</button>
    </ActionPanel>}
  </section>;
}

function ReplacementPanel({simple,open,toggle,children}:{simple:boolean;open:boolean;toggle:(v:boolean)=>void;children:React.ReactNode}) {
  if(!simple)return <details className="rounded-lg border p-3"><summary className="cursor-pointer font-semibold">Periksa daftar pengganti</summary>{children}</details>;
  return <>
    <button className="flex items-center gap-2 text-sm font-medium text-brand-800 dark:text-amber-300 min-h-10 hover:underline" onClick={()=>toggle(true)}><Users size={16}/>Periksa daftar pengganti</button>
    {open && <ActionPanel title="Periksa daftar pengganti" close={()=>toggle(false)}>{children}</ActionPanel>}
  </>;
}

function RosterEntry({row,slot,close,refresh}:{row:Person;slot:Slot;close:()=>void;refresh:()=>void}) {
  const [member,setMember]=useState<{id:string;nickname:string}|null>(null);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const [time,setTime]=useState(()=>new Date(Date.now()+7*3600000).toISOString().slice(0,16));
  useEffect(()=>{
    let live=true;
    db.from('assignments').select('user_id,users(nickname,nama_panggilan)')
      .eq('id',row.id).eq('event_id',slot.event_id).eq('slot_number',slot.slot).single()
      .then(({data,error}:any)=>{
        if(!live)return;
        if(error || !data?.users?.nickname || data.users.nama_panggilan!==row.name)
          setError('Penugasan tidak dapat dipastikan. Muat ulang daftar petugas.');
        else setMember({id:data.user_id,nickname:data.users.nickname});
      });
    return ()=>{live=false};
  },[slot,row]);
  async function save(){
    if(!member || saving)return;
    setSaving(true);
    try {
      const {data,error}=await db.rpc('record_duty',{
        p_assignment:row.id,p_event:slot.event_id,p_slot:slot.slot,p_member:member.id,
        p_method:'manual',p_time:jakartaLocalToISO(time),p_reason:'Kehadiran diperiksa langsung dari daftar petugas',
        p_replaced:null,p_card:null
      });
      if(error)throw error;
      toast.success(row.name+' · '+(data.duplicate?'Sudah tercatat':data.pending?'Menunggu pemeriksaan PIC':'Hadir'));
      refresh();
    }catch(e:any){setError(e.message || 'Gagal menyimpan. Periksa riwayat sebelum mencoba lagi.');setSaving(false)}
  }
  return <ActionPanel title="Konfirmasi kehadiran" close={()=>{if(!saving)close()}}>
    <p className="font-bold">{row.name} {member && <span className="font-normal">@{member.nickname}</span>}</p>
    <p className="text-sm">{slotText(slot)} WIB</p>
    <label className="block text-sm">Waktu hadir sebenarnya (WIB)
      <input className="input mt-1" type="datetime-local" value={time} disabled={saving} onChange={e=>setTime(e.target.value)}/>
    </label>
    <p className="text-sm">Dengan menyimpan, Anda menyatakan sudah memeriksa kehadiran petugas ini secara langsung. Catatan disimpan sebagai presensi manual.</p>
    {error && <p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
    {!member && error ? <button className="btn-outline" onClick={refresh}>Muat ulang</button> :
      <button className="btn-primary w-full" disabled={!member || !time || saving} onClick={save}>{saving?'Menyimpan…':'Simpan kehadiran'}</button>}
  </ActionPanel>;
}
