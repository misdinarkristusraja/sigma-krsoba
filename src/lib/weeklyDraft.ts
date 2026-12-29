import {massSlots,serializeMassSlots,type ParsedSlotSchedule} from './swapUtils';
export type DraftWeek={saturday:string;sunday:string;slots:ParsedSlotSchedule[];existing:boolean;selected:boolean};
export function draftWeek(week:{saturday:string;sunday:string},existing:boolean,today:string):DraftWeek {
  const slots=massSlots({tanggal_tugas:week.sunday,tipe_event:'Mingguan',jumlah_misa:4})
    .filter(s=>s.tanggal>=today);
  return {...week,slots,existing,selected:!existing && slots.length>0};
}
export function weeklyNote(week:DraftWeek,today:string){
  if(week.existing || !week.selected || !week.slots.length || week.slots.length>4)
    throw new Error('Pilih satu hingga empat misa per pekan.');
  if(week.slots.some(s=>s.tanggal<today || ![week.saturday,week.sunday].includes(s.tanggal)))
    throw new Error('Periksa tanggal misa pada pekan yang dipilih.');
  const sorted=[...week.slots].sort((a,b)=>(a.tanggal+a.jam.replace(':','.')).localeCompare(b.tanggal+b.jam.replace(':','.')));
  return serializeMassSlots(sorted.map((s,i)=>({...s,slot:i+1})));
}
