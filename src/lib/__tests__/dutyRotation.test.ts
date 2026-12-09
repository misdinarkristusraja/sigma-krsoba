import { expect, it } from 'vitest';
import { allocateDuties, isJunior } from '../dutyRotation';

it('uses the WIB account anniversary, including leap-day accounts', () => {
  expect(isJunior('2024-02-28T19:00:00Z', '2025-02-27')).toBe(true);
  expect(isJunior('2024-02-28T19:00:00Z', '2025-02-28')).toBe(false);
});

it('allocates members restricted to one time before filling flexible slots', () => {
  const result = allocateDuties(
    [{ id: 'senior', created_at: '2020-01-01T00:00:00Z' }, { id: 'junior', created_at: '2026-06-01T00:00:00Z' }],
    [{ slot: 1, tanggal: '2026-12-06', jam: '06.00' }, { slot: 2, tanggal: '2026-12-06', jam: '08.00' }],
    [], { juniorTimes: ['06:00'], limit: 2, gapDays: 7 }, 1,
  );
  expect(result.map(a => [a.slot_number, a.user_id])).toEqual([[1, 'junior'], [2, 'senior']]);
});

it('prioritizes older duties and respects nearby future bookings and the rolling cap', () => {
  const members = ['old', 'recent', 'busy', 'booked'].map(id => ({ id, created_at: '2020-01-01T00:00:00Z' }));
  const result = allocateDuties(members, [{ slot: 1, tanggal: '2026-12-20', jam: '06.00' }], [
    { user_id: 'old', date: '2026-11-05' },
    { user_id: 'recent', date: '2026-12-08' },
    { user_id: 'busy', date: '2026-11-25' },
    { user_id: 'busy', date: '2026-12-01' },
    { user_id: 'booked', date: '2026-12-22' },
  ], { juniorTimes: ['06:00'], limit: 2, gapDays: 7 }, 3);
  expect(result.map(a => a.user_id)).toEqual(['old', 'recent']);
});
