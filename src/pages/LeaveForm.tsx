import { useEffect,useState } from 'react';
import toast from 'react-hot-toast';
import { availabilityWindow } from '../lib/availability';
import { supabase } from '../lib/supabase';

export default function LeaveForm({userId}:{userId:string}){
  const {open,start,end}=availabilityWindow();
  const [rows,setRows]=useState<{id:string;starts:string;ends:string}[]>([]);
  const [busy,setBusy]=useState(false);
  const [version,setVersion]=useState(0);
  useEffect(()=>{
    let live=true;
    (supabase as any).from('duty_leave').select('id,starts,ends').eq('user_id',userId)
      .gte('ends',start).order('starts').then(({data,error}:any)=>{
        if(!live)return;
        if(error) toast.error('Daftar cuti belum termuat');
        else setRows(data);
      });
    return ()=>{live=false;};
  },[userId,version,start]);
  async function save(value:string|FormData){
    setBusy(true);
    try{
      const source=(supabase as any).from('duty_leave');
      const {error,data}=await (typeof value==='string'?source.delete().eq('id',value):source.insert(Object.fromEntries(value))).select('id').single();
      if(error||!data)toast.error(error?.message || 'Cuti gagal disimpan');
      else {toast.success('Daftar cuti diperbarui');setVersion(x=>x+1);}
    }finally{setBusy(false);}
  }
  return <details className="card" open={open || rows.length>0}>
    <summary className="font-semibold cursor-pointer">Cuti tugas · tanggal 10–20 WIB untuk bulan berikutnya</summary>
    <p className="text-sm my-2">Tanggal cuti dikecualikan dari penjadwalan. Jika sudah dijadwalkan atau di luar periode pengajuan, hubungi koordinator.</p>
    {rows.map(r=><div key={r.id}>{r.starts} sampai {r.ends} {open&&<button disabled={busy} className="btn-outline" onClick={()=>save(r.id)}>Batalkan</button>}</div>)}
    {open&&<form className="flex flex-wrap gap-2 items-end" onSubmit={e=>{e.preventDefault();void save(new FormData(e.currentTarget));}}>
      <label>Mulai<input required name="starts" type="date" className="input" min={start} max={end}/></label>
      <label>Sampai<input required name="ends" type="date" className="input" min={start} max={end}/></label>
      <label>Alasan<select required className="input" name="category"><option value="">Pilih</option><option>Pendidikan</option><option>Kesehatan</option><option>Keluarga penting</option></select></label>
      <button disabled={busy} className="btn-primary">Ajukan cuti</button>
    </form>}
  </details>;
}
