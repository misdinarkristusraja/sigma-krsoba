import { expect, it } from 'vitest';
import { recapStart } from '../servicePeriod';
import { assignmentAgenda } from '../assignmentAgenda';
import { dutyPriority, DEFAULT_ROTATION } from '../dutyRotation';

it('starts fresh in January without dropping the December rehearsal', () => {
  expect(recapStart(3, '2027-01-01')).toBe('2027-01-01');
  expect(recapStart(1, '2027-03-31')).toBe('2027-02-28');
  const event = { id: 'e', nama_event: 'Misa', tipe_event: 'Mingguan', jumlah_misa: 1,
    tanggal_tugas: '2027-01-03', tanggal_latihan: '2026-12-30', draft_note: 'Jam: Slot 1: 08.00|2027-01-03#8' };
  const agenda = assignmentAgenda({id:'a', slot_number:1, events:event});
  expect(agenda.map(row => row.date)).toEqual(['2027-01-03','2026-12-30']);
  expect(agenda[0].time).toBe('08:00');
  const previous = Date.parse('2026-12-31T00:00:00Z') / 86400000;
  expect(dutyPriority({id:'m',created_at:'2020-01-01'}, [previous],
    {slot:1,tanggal:'2027-01-03',jam:'08:00'}, DEFAULT_ROTATION)?.load).toBe(0);
});
