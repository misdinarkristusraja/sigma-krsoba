import {it,expect} from 'vitest';
import {draftWeek,weeklyNote} from '../weeklyDraft';
import {massSlots} from '../swapUtils';
const weekend={saturday:'2027-01-30',sunday:'2027-01-31'};
const today='2026-12-29';
const week=draftWeek(weekend,false,today);
it('records actual dates and times for a weekly draft',()=>{
  expect(massSlots({draft_note:weeklyNote(week,today)})).toEqual(week.slots);
  const single={...week,slots:[week.slots[2]]};
  expect(weeklyNote(single,today)).toBe('Jam: Slot 1: 08.00|2027-01-31');
});
it('excludes existing and elapsed schedules and rejects conflicting times',()=>{
  expect(draftWeek(weekend,true,today).selected).toBe(false);
  expect(draftWeek(weekend,false,'2027-02-01').selected).toBe(false);
  expect(draftWeek(weekend,false,weekend.sunday).slots).toHaveLength(3);
  expect(()=>weeklyNote({...week,slots:[week.slots[0],week.slots[0]]},today)).toThrow();
  expect(()=>weeklyNote(week,weekend.sunday)).toThrow();
});
