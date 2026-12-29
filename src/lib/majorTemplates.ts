import type {MajorMassSlotConfig} from '../types/majorMass';
export const DEFAULT_WEIGHTS=[35,30,20,10,5] as const;
export function easterSeries(date:string):MajorMassSlotConfig[]{
  const start=new Date(date+'T00:00:00Z');
  if(start.getUTCDay()!==0)throw new Error('Tanggal Paskah harus hari Minggu.');
  const day=(offset:number)=>new Date(+start+offset*86400000).toISOString().slice(0,10);
  const result:MajorMassSlotConfig[]=[];
  function add(name:string,offset:number,times:string[],quota:number,rank:number,color='Putih'){
    times.forEach((time,i)=>result.push({
      id:'ps-'+result.length,name:name+' '+(i+1),date:day(offset),time,quota,color,priorityRank:rank+i,
      rehearsalDate:day(({ '-7':-15,'-3':-12,'-2':-11,'-1':-10,'0':-8 } as Record<string,number>)[offset]),rehearsalTime:['09:00','11:00','14:00','16:00'][i],rehearsalNotes:'Latihan '+name
    }));
  }
  add('Minggu Palma',-7,['06:00','08:00','10:00','17:30'],10,11,'Merah');
  add('Kamis Putih',-3,['17:00','20:00'],12,7);
  add('Jumat Agung',-2,['15:00','18:00'],12,9,'Merah');
  add('Vigili Paskah',-1,['18:00','21:00'],14,1);
  add('Paskah',0,['06:00','08:00','10:00','17:30'],10,3);
  return result.sort((a,b)=>a.priorityRank-b.priorityRank);
}
export function batchMasses(date:string,name:string,times:string,quota:number,existing:MajorMassSlotConfig[]){
  const hours=times.split(',').map(t=>t.trim().replace('.',':'));
  const taken=new Set(existing.map(s=>s.date+s.time));
  if(!date || !name.trim() || !Number.isInteger(quota)||quota<1||quota>30||existing.length+hours.length>30)
    throw new Error('Isi nama, tanggal dan kuota 1–30. Maksimal 30 misa.');
  return hours.map((time,i)=>{
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||taken.has(date+time))throw new Error('Jam tidak valid atau sudah digunakan.');
    taken.add(date+time);
    return {id:'batch-'+date+time,name:name.trim()+' '+(i+1),date,time,quota,priorityRank:existing.length+i+1};
  });
}
