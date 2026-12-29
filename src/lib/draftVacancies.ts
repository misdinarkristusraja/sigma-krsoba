import {allocateDuties,assessDuty,indexDutyDates,type loadDutyRotation} from './dutyRotation';
import {massSlots,needsWeeklySlotReview,todayStr} from './swapUtils';

type WeeklyEvent = Parameters<typeof massSlots>[0] & {
  id:string;is_draft:boolean;jumlah_petugas:number|null;
  assignments:{user_id:string;slot_number:number;position:number}[];
};
export function draftVacancies(ev:WeeklyEvent,rotation:Awaited<ReturnType<typeof loadDutyRotation>>,today=todayStr()){
  if(!ev.is_draft || ev.tipe_event!=='Mingguan' || needsWeeklySlotReview(ev)) throw new Error('Periksa kembali status dan jam draf.');
  const occupied=new Set(ev.assignments.map(a=>a.user_id));
  const members=rotation.members.filter(m=>!occupied.has(m.id));
  const bookings=rotation.bookings.filter(b=>b.event_id!==ev.id);
  const dates=indexDutyDates(bookings.filter(b=>!b.series));
  const slots=massSlots(ev).filter(s=>s.tanggal>=today).map(s=>{
    const taken=ev.assignments.filter(a=>a.slot_number===s.slot);
    const quota=s.quota ?? ev.jumlah_petugas ?? 8;
    const free=Array.from({length:quota},(_,i)=>i+1).filter(p=>!taken.some(a=>a.position===p));
    return {...s,quota:Math.max(0,Math.min(free.length,quota-taken.length)),free};
  }).filter(s=>s.quota>0);
  const rows=allocateDuties(members,slots,bookings,rotation.rules,8).map(row=>({
    ...row,event_id:ev.id,position:slots.find(s=>s.slot===row.slot_number)!.free[row.position-1]
  }));
  const summary=slots.map(slot=>{
    const selected=rows.filter(r=>r.slot_number===slot.slot);
    const reasons:Record<string,number>={};
    for(const member of members){
      if(selected.some(r=>r.user_id===member.id))continue;
      const result=bookings.some(b=>b.series && b.user_id===member.id && b.date===slot.tanggal)?'Misa Besar di hari yang sama':assessDuty(member,dates.get(member.id)||[],slot,rotation.rules);
      const key=typeof result==='string'?result:rows.some(r=>r.user_id===member.id)?'Dipilih di jam lain':'Cadangan';
      reasons[key]=(reasons[key]||0)+1;
    }
    return {slot,reasons,remaining:slot.quota-selected.length,names:selected.map(r=>members.find(m=>m.id===r.user_id)?.nama_panggilan)};
  });
  return {rows,summary,ready:rotation.members.length,occupied:occupied.size};
}
