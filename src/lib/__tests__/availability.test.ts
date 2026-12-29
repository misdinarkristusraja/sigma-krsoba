import { expect,it } from 'vitest';
import { allocateDuties,DEFAULT_ROTATION } from '../dutyRotation';
import { availabilityWindow } from '../availability';

it('opens the next month on days 10–20 WIB across December',()=>{
  for(const [day,open] of [[9,false],[10,true],[20,true],[21,false]] as const){
    expect(availabilityWindow(new Date(Date.UTC(2026,11,day-1,17)))).toMatchObject({open,start:'2027-01-01',end:'2027-01-31'});
  }
});
it('rotates for twelve weeks respecting availability, junior times and limits',()=>{
  const members=['retired','leave','junior','pengurus','other','senior','senior2'].map(id=>({
    id,created_at:id==='junior'?'2026-11-01':'2020-01-01',
    role:id==='retired'?'Misdinar_Retired':id==='pengurus'?'Pengurus':'Misdinar_Aktif',
    leave:id==='leave'?[{starts:'2027-01-01',ends:'2027-01-31'}]:[]
  }));
  const history:{date:string,user_id:string}[]=[];
  for(let i=0;i<12;i++){
    const date=new Date(Date.UTC(2027,0,3+i*7)).toISOString().slice(0,10);
    const rows=allocateDuties(members,['06:00','08:00'].map((jam,i)=>({slot:i+1,jam,tanggal:date})),history,DEFAULT_ROTATION,1);
    expect(rows).toHaveLength(2);
    for(const row of rows){
      expect(row.user_id).not.toEqual('retired');
      if(row.user_id==='leave') expect(date>'2027-01-31').toBe(true);
      if(row.user_id==='junior') expect(row.slot_number).toBe(1);
      history.push({date,user_id:row.user_id});
      expect(history.filter(h=>h.user_id===row.user_id && Date.parse(date)-Date.parse(h.date)<28*86400000).length).toBeLessThanOrEqual(2);
    }
  }
  expect(new Set(history.map(h=>h.user_id)).size).toBe(6);
});
