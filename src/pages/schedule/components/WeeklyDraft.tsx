import {useState} from 'react';
import {ActionPanel} from '@/components/ActionPanel';
import {formatDate,getWeekends} from '@/lib/utils';
import {todayStr} from '@/lib/swapUtils';
import {draftWeek,weeklyNote,type DraftWeek} from '@/lib/weeklyDraft';

export function WeeklyDraft({month,year,existing,close,create}:{
  month:number;year:number;existing:string[];close:()=>void;create:(weeks:DraftWeek[])=>void
}){
  const today=todayStr();
  const [weeks,setWeeks]=useState(()=>getWeekends(year,month).map(w=>({...draftWeek(w,existing.includes(w.sunday),today),selected:false})));
  const [editing,setEditing]=useState('');
  const selected=weeks.filter(w=>w.selected);
  const count=selected.reduce((sum,w)=>sum+w.slots.length,0);
  function update(w:DraftWeek,change:Partial<DraftWeek>){
    setWeeks(prev=>prev.map(row=>row.sunday===w.sunday?{...row,...change}:row));
  }
  let error='';
  try {selected.forEach(w=>weeklyNote(w,today))}catch(e:any){error=e.message}
  return <ActionPanel title={'Draf mingguan · '+formatDate(weeks[0].sunday,'MMMM yyyy')} close={close}>
    <p className="text-sm">Pilih pekan dan periksa jam misa dalam WIB. Jadwal yang sudah ada tetap utuh.</p>
    {weeks.some(w=>!w.existing && w.sunday>=today) && <label className="flex items-center gap-2 py-2 text-sm">
      <input type="checkbox" checked={weeks.every(w=>w.existing || w.sunday<today || w.selected)}
        onChange={e=>setWeeks(weeks.map(w=>({...w,selected:!w.existing && w.sunday>=today && e.target.checked})))}/>
      Pilih semua pekan yang tersedia
    </label>}
    {weeks.map(w=>{
      const locked=w.existing || w.sunday<today;
      const edit=editing===w.sunday && w.selected;
      return <div key={w.sunday} className="border-b border-slate-200 dark:border-slate-700 pb-3">
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 py-2 text-sm font-semibold">
            {!locked && <input type="checkbox" checked={w.selected} onChange={e=>update(w,{selected:e.target.checked})}/>}
            {formatDate(w.sunday,'EEEE, d MMMM')}
          </label>
          {locked?<span className="text-xs">{w.existing?'Sudah ada':'Terlewat'}</span>:w.selected &&
            <button className="btn-ghost btn-sm" onClick={()=>setEditing(edit?'':w.sunday)}>{edit?'Selesai':'Atur jam'}</button>}
        </div>
        {w.selected && !edit && <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {[w.saturday,w.sunday].map(day=>{
            const times=w.slots.filter(s=>s.tanggal===day).map(s=>s.jam.replace('.',':')).sort();
            return times.length?<span className="block" key={day}>{formatDate(day,'EEE, d MMM')} · {times.join(' / ')}</span>:null;
          })}
        </p>}
        {edit && <>
          {w.slots.map((s,i)=><div key={i} className="flex items-center gap-1 my-2 flex-wrap">
            {[w.saturday,w.sunday].filter(day=>day>=today).map(day=><button key={day} aria-pressed={s.tanggal===day}
              className="p-2 text-xs rounded-lg aria-pressed:bg-brand-800 aria-pressed:text-white"
              onClick={()=>update(w,{slots:w.slots.map(t=>t===s?{...s,tanggal:day}:t)})}>{formatDate(day,'EEE d')}</button>)}
            <input type="time" aria-label={'Jam misa '+(i+1)} className="rounded-lg p-2 text-sm bg-slate-100 dark:bg-slate-800"
              value={s.jam.replace('.',':')} onChange={e=>update(w,{slots:w.slots.map(t=>t===s?{...s,jam:e.target.value}:t)})}/>
            <button className="btn-ghost btn-sm" disabled={w.slots.length===1} onClick={()=>update(w,{slots:w.slots.filter(t=>t!==s)})}>Hapus</button>
          </div>)}
          {w.slots.length<4 && <button className="btn-outline btn-sm" onClick={()=>update(w,{slots:[...w.slots,{slot:w.slots.length+1,tanggal:w.sunday,jam:''}]})}>Tambah misa</button>}
        </>}
      </div>;
    })}
    {error && <p role="alert" className="text-sm text-red-600 dark:text-red-300">{error}</p>}
    <p className="text-sm">{selected.length} pekan · {count} misa · {8*count} posisi. Periksa petugas, PIC dan latihan sebelum terbit.</p>
    <button disabled={!selected.length || !!error} className="btn-primary w-full" onClick={()=>create(selected)}>Buat draf</button>
  </ActionPanel>;
}
