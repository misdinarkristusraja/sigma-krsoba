import {it,expect} from 'vitest';
import {easterSeries,batchMasses,DEFAULT_WEIGHTS} from '../majorTemplates';
import {allocateDuties,majorMassRotation,DEFAULT_ROTATION,type DutyBooking} from '../dutyRotation';
import {allocateMajorMassSlots} from '../majorMassEngine';
import {massSlots} from '../swapUtils';
const pool=Array.from({length:80},(_,i)=>({
  id:String(i),nickname:'sim'+i,nama_panggilan:'Sim '+i,nama_lengkap:'Sim '+i,role:i<10?'Pengurus':'Misdinar_Aktif',
  created_at:'2026-11-01',leave:[],isSenior:i%2===0,kScore:100-i,k6Count:0,totalHadirTugas:4
}));
const rules={...DEFAULT_ROTATION,allJuniorTimes:true};
it('covers all 128 February positions with 80 people and varied hours',()=>{
  const history:DutyBooking[]=[];
  for(const d of ['07','14','21','28']){
    const slots=massSlots({tanggal_tugas:'2027-02-'+d,tipe_event:'Mingguan',jumlah_misa:4});
    const rows=allocateDuties(pool,slots,history,rules,8);
    expect(new Set(rows.map(r=>r.user_id)).size).toBe(32);
    for(const r of rows){
      const s=slots[r.slot_number-1];
      history.push({user_id:r.user_id,date:s.tanggal,time:s.jam});
    }
  }
  for(const m of pool){
    const days=history.filter(b=>b.user_id===m.id);
    expect([1,2]).toContain(days.length);
    expect(new Set(days.map(b=>b.time)).size).toBe(days.length);
    if(days.length===2)expect(Date.parse(days[1].date)-Date.parse(days[0].date)).toBeGreaterThanOrEqual(7*86400000);
  }
});
it('uses series limits without the weekly gap and still rejects same-day conflicts',()=>{
  const check=majorMassRotation({members:pool,rules,bookings:[{user_id:'0',date:'2027-03-24'}]});
  expect(check('0','2027-03-24','17:00',new Set())).toBeNull();
  expect(check('0','2027-03-26','17:00',new Set(['2027-03-25']))).toBeTruthy();
  expect(check('0','2027-03-26','17:00',new Set(['2027-03-26']))).toBeNull();
  expect(check('0','2027-03-27','17:00',new Set(['2027-03-25','2027-03-26']))).toBeNull();
});
it('fills 14 celebrations with 156 unique person-days and prioritizes proven attendance',()=>{
  const slots=easterSeries('2027-03-28');
  const result=allocateMajorMassSlots(pool,slots,{weights:[...DEFAULT_WEIGHTS],maxDutyPerMember:2,balanceSeniorJunior:true,seniorRatio:.5,
    seriesName:'Test',seriesType:'pekan_suci',evalStartDate:'2026-08-01',evalEndDate:'2026-12-29',k6PenaltyWeight:0,avoidConsecutiveDays:false},
    majorMassRotation({members:pool,rules,bookings:[]}));
  expect(result.warnings).toEqual([]);
  expect(result.slots[0].assigned.some(a=>a.member.id==='0')).toBe(true);
  const days=result.slots.flatMap(s=>s.assigned.map(a=>a.member.id+'/'+s.config.date));
  expect(days).toHaveLength(156);
  expect(new Set(days).size).toBe(156);
  for(const m of pool)expect(days.filter(day=>day.startsWith(m.id+'/')).length).toBeLessThanOrEqual(2);
});
it('adds multiple times and rejects conflicts before saving',()=>{
  const batch=batchMasses('2027-03-28','Test','06:00,08.00',8,[]);
  expect(batch).toHaveLength(2);
  expect(()=>batchMasses('2027-03-28','Test','08:00',8,batch)).toThrow();
  expect(()=>batchMasses('2027-03-28','Test','09:00,09:00',8,[])).toThrow();
});
