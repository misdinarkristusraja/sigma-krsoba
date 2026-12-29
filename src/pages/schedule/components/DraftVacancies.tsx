import {useState} from 'react';
import {supabase} from '@/lib/supabase';
import {loadDutyRotation} from '@/lib/dutyRotation';
import {draftVacancies} from '@/lib/draftVacancies';
import {formatDate} from '@/lib/utils';
import {ActionPanel} from '@/components/ActionPanel';
import toast from 'react-hot-toast';

async function inspectDraft(id:string){
  const [{data,error},rotation]=await Promise.all([
    (supabase as any).from('events').select('id,is_draft,tipe_event,tanggal_tugas,jumlah_misa,jumlah_petugas,draft_note,assignments(user_id,slot_number,position)')
      .eq('id',id).single(),
    loadDutyRotation(supabase)
  ]);
  if(error)throw error;
  return draftVacancies(data,rotation);
}

export function DraftVacancies({id,reload}:{id:string;reload:()=>void}){
  const [plan,setPlan]=useState<ReturnType<typeof draftVacancies>>();
  const [busy,setBusy]=useState(false);
  async function run(){
    setBusy(true);
    try{
      const next=await inspectDraft(id);
      if(!plan){setPlan(next);return}
      if(JSON.stringify(plan)!==JSON.stringify(next)){
        setPlan(next);
        toast('Jadwal atau kandidat berubah. Periksa ulang usulannya.');
        return;
      }
      if(!next.rows.length)return;
      const {error}=await (supabase as any).from('assignments').insert(next.rows);
      if(error)throw error;
      setPlan(undefined);
      toast.success(next.rows.length+' petugas ditambahkan ke draf.');
      reload();
    }catch(e:any){toast.error(e.message || 'Gagal memeriksa draf.');}
    finally{setBusy(false)}
  }
  return <>
    <button className="btn-ghost text-sm" disabled={busy} onClick={run}>{busy?'Memeriksa…':'Periksa posisi kosong'}</button>
    {plan && <ActionPanel title="Posisi kosong" close={()=>{if(!busy)setPlan(undefined)}}>
      <p className="text-sm">{plan.ready} akun siap bertugas · {plan.occupied} sudah terjadwal di acara ini. Petugas yang sudah dipilih tetap pada posisinya.</p>
      {!plan.summary.length && <p>Tidak ada posisi kosong untuk tanggal mendatang.</p>}
      {plan.summary.map(({slot,reasons,remaining,names})=><div key={slot.slot} className="text-sm border-t border-slate-300 dark:border-slate-700 pt-3 space-y-1">
        <strong>Misa {slot.slot} · {formatDate(slot.tanggal,'d MMM yyyy')} · {slot.jam.replace('.',':')} WIB</strong>
        {!!names.length && <p>Usulan tambahan — {names.join(', ')}</p>}
        <p>{remaining} posisi tersisa setelah usulan.</p>
        {Object.entries(reasons).map(([label,count])=><p key={label}>{label} · {count}</p>)}
        {remaining>0 && <p className="text-amber-800 dark:text-amber-300">Tidak ada kandidat lain yang memenuhi aturan untuk jam ini.</p>}
      </div>)}
      {!!plan.rows.length && <button className="btn-primary w-full" disabled={busy} onClick={run}>Tambahkan {plan.rows.length} petugas ke draf</button>}
    </ActionPanel>}
  </>;
}
