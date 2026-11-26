import { describe, expect, it } from 'vitest';
import { toEventRecapRow, aggregateWeeklyPoints } from '../eventRecap';

describe('toEventRecapRow', () => {
  it('preserves separate event identity and pending status', () => {
    expect(toEventRecapRow({ event_id: 'one', week_start: '2026-09-05', is_final: false, kondisi: null, events: { nama_event: 'Misa A', tanggal_tugas: '2026-09-06' } })).toMatchObject({
      event_id: 'one', week_start: '2026-09-05', week_end: '2026-09-11', event_name: 'Misa A', event_date: '2026-09-06', is_final: false, kondisi: null,
    });
  });
  it('sums two events in one week without inventing a single condition', () => {
    expect(aggregateWeeklyPoints([
      { week_start: '2026-09-05', poin: 4, kondisi: 'K2a' },
      { week_start: '2026-09-05', poin: 3, kondisi: 'K3a' },
      { week_start: '2026-08-29', poin: -1, kondisi: 'K6' },
    ])).toEqual([
      { week_start: '2026-09-05', poin: 7, kondisi: null, eventCount: 2 },
      { week_start: '2026-08-29', poin: -1, kondisi: 'K6', eventCount: 1 },
    ]);
  });
});
