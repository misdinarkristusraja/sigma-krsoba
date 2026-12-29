import {it,expect} from 'vitest';
import {draftVacancies} from '../draftVacancies';
import {parseRotation,allocateDuties,DEFAULT_ROTATION as rules,loadDutyRotation} from '../dutyRotation';
const slot={slot:1,tanggal:'2027-02-07',jam:'08.00'};
const members=Array.from({length:5},(_,i)=>({id:String(i),role:i<2?'Pengurus':'Misdinar_Aktif',created_at:i===0?'2024-12-19':'2026-12-29',status_jadwal:'Siap_Bertugas'}));
it('admits both ready officers at 08 and all five at 06',()=>{
  expect(allocateDuties(members,[slot],[],rules,8).map(r=>r.user_id)).toEqual(['0','1']);
  expect(allocateDuties(members,[{...slot,jam:'06:00'}],[],rules,8)).toHaveLength(5);
});
it('keeps leave, minimum spacing and the rolling cap for new officers',()=>{
  const officer=members[1];
  expect(allocateDuties([{...officer,leave:[{starts:slot.tanggal,ends:slot.tanggal}]}],[slot],[],rules,8)).toHaveLength(0);
  for(const dates of [['2027-02-02'],['2027-01-17','2027-01-24']])
    expect(allocateDuties([officer],[slot],dates.map(date=>({user_id:officer.id,date})),rules,8)).toHaveLength(0);
});
it('counts other drafts when generating in separate runs',async()=>{
  const table:any={users:[members[0]],assignments:[{user_id:'0',event_id:'e',slot_number:1,events:{is_draft:true,tipe_event:'Mingguan',tanggal_tugas:'2027-02-06',draft_note:'Jam: Slot 1: 08.00|2027-02-06'}}]};
  const rotation=await loadDutyRotation({from:(key:string)=>{
    const q:any={select:()=>q,eq:()=>q,in:()=>q,order:()=>q,range:()=>({data:table[key]||[]}),maybeSingle:()=>({data:null})};return q;
  }});
  expect(allocateDuties(rotation.members,[slot],rotation.bookings,rules,8)).toHaveLength(0);
});
it('fills eight unique positions and rotates through sixteen available people over twelve weeks',()=>{
  const pool=Array.from({length:16},(_,i)=>({...members[0],id:String(i)}));
  const history:{user_id:string;date:string}[]=[];
  for(let i=0;i<12;i++){
    const date=new Date(Date.UTC(2027,1,7+7*i)).toISOString().slice(0,10);
    const rows=allocateDuties(pool,[{...slot,tanggal:date}],history,rules,8);
    expect(new Set(rows.map(r=>r.user_id)).size).toBe(8);
    history.push(...rows.map(r=>({date,user_id:r.user_id})));
  }
  for(const m of pool)expect(history.filter(r=>r.user_id===m.id)).toHaveLength(6);
});
it('spreads a shortage across equal services instead of leaving one empty',()=>{
  expect(allocateDuties([members[0],{...members[0],id:'x'}],[slot,{...slot,slot:2,jam:'17:30'}],[],rules,8).map(r=>r.slot_number)).toEqual([1,2]);
});

const draft={id:'e',tipe_event:'Mingguan',is_draft:true,jumlah_misa:1,jumlah_petugas:8,tanggal_tugas:slot.tanggal,
  draft_note:'Jam: Slot 1: 08.00|2027-02-07',assignments:[{user_id:'0',slot_number:1,position:1}]};
it('allows any time when configured and keeps the existing position',()=>{
  const rotation={members:members.map(m=>({...m,leave:[]})),rules:parseRotation(JSON.stringify({...rules,allJuniorTimes:true})),bookings:[]};
  const plan=draftVacancies(draft,rotation,'2027-01-01');
  expect(plan.rows.map(r=>r.position)).toEqual([2,3,4,5]);
  expect(plan.summary[0].remaining).toBe(3);
  expect(draftVacancies({...draft,assignments:[...draft.assignments,...plan.rows]},rotation,'2027-01-01').rows).toHaveLength(0);
  expect(()=>draftVacancies({...draft,is_draft:false},rotation,'2027-01-01')).toThrow();
  expect(draftVacancies(draft,{...rotation,rules},'2027-01-01').summary[0].reasons).toEqual({'Batas jam anggota baru':3});
  expect(()=>parseRotation(JSON.stringify({...rules,allJuniorTimes:'false'}))).toThrow();
});
it('never relaxes leave, retired or readiness checks in all-hours mode',()=>{
  const pool=[{...members[2],role:'Misdinar_Retired'},{...members[3],status_jadwal:'Cuti'},
    {...members[4],leave:[{starts:slot.tanggal,ends:slot.tanggal}]}];
  expect(allocateDuties(pool,[slot],[],{...rules,allJuniorTimes:true},8)).toEqual([]);
});
