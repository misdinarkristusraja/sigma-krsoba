import { describe, expect, it } from 'vitest';
import { trainingSessions } from '../trainingSessions';

describe('trainingSessions', () => {
  it('prefers explicit sessions and sorts by date and time', () => {
    expect(trainingSessions({ tanggal_latihan: '2026-09-01', event_latihan: [
      { id: '2', tanggal: '2026-09-05', jam: '08:00', lokasi: 'Aula' },
      { id: '1', tanggal: '2026-09-04', jam: '19:00', lokasi: null },
    ] }).map(s => s.id)).toEqual(['1', '2']);
  });
  it('shows both legacy dates without inventing another time', () => {
    expect(trainingSessions({ tanggal_latihan: '2026-09-04', latihan_hari_alt: '2026-09-05', latihan_times: ['19:00'] }))
      .toEqual([{ id: 'legacy-primary', tanggal: '2026-09-04', jam: '19:00', lokasi: null },
        { id: 'legacy-alternative', tanggal: '2026-09-05', jam: null, lokasi: null }]);
  });
  it('does not show sessions for an event without rehearsal', () => {
    expect(trainingSessions({ tanpa_latihan: true, tanggal_latihan: '2026-09-04' })).toEqual([]);
  });
});
