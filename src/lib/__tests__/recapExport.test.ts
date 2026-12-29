import {it,expect,vi} from 'vitest';
import {downloadCSV} from '../utils';
import {fetchAllPages} from '../pagination';
import {attendanceSummary} from '../attendanceSummary';

it('keeps every filtered member ID and total in exported CSV beyond 1000 records',async()=>{
 const input=Array.from({length:1107},(_,i)=>({id:i,region:i%13===0?'B':'A',role:'Pengurus',
    ...attendanceSummary([{is_dijadwalkan:true,is_hadir_tugas:i%2===0,is_walk_in:false,is_hadir_latihan:true,kondisi:null}])}));
 const rows=(await fetchAllPages(async(a,b)=>({data:input.slice(a,b+1),error:null}))).filter(m=>m.region==='A' && m.role==='Pengurus');
 expect(rows.length).toBeGreaterThan(1000);
 let file:Blob|undefined;
 vi.stubGlobal('document',{createElement:()=>({click:vi.fn()})});
 const url=vi.spyOn(URL,'createObjectURL').mockImplementation(blob=>{file=blob as Blob;return 'blob:test';});
 try{
  downloadCSV(rows,[{key:'id',label:'ID'},{key:'duties',label:'Hadir'}],'test.csv');
  const actual=(await file!.text()).split('\n').slice(1);
  expect(actual).toEqual(rows.map(m=>'"'+m.id+'","'+m.duties+'"'));
 }finally{url.mockRestore();vi.unstubAllGlobals();}
});
it('rejects a partial report if the next page fails',async()=>{
 await expect(fetchAllPages(async a=>a===0?{data:Array(1000).fill(0),error:null}:{data:null,error:new Error('page two')})).rejects.toThrow('page two');
});
