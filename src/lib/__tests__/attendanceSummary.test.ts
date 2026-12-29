import {it,expect} from 'vitest';
import {attendanceSummary} from '../attendanceSummary';
const row={is_hadir_tugas:false,is_hadir_latihan:true,is_dijadwalkan:false,is_walk_in:false,kondisi:'K4a'};
it('never infers service from a condition, training or a pending assignment',()=>{
 expect(attendanceSummary([row,{...row,kondisi:'K1',is_walk_in:true},{...row,is_dijadwalkan:true,kondisi:null}]))
 .toMatchObject({duties:0,rate:null,unresolved:1,walkIns:0});
});
it('counts help separately and excludes excused and unresolved positions from rates',()=>{
 const assigned={...row,is_dijadwalkan:true};
 expect(attendanceSummary([{...assigned,kondisi:'K5'},{...assigned,kondisi:'K6'},{...assigned,kondisi:'K2a',is_hadir_tugas:true},
 {...row,is_walk_in:true,is_hadir_tugas:true,kondisi:'K1'}])).toMatchObject({duties:2,assigned:3,walkIns:1,rate:50});
});
