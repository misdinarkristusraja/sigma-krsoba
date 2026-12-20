import { describe, expect, it } from 'vitest';
import { activeTrainingCandidates, activeTrainingQRCandidates, selectTrainingEvent, selectTrainingCandidate } from '../trainingSelection';

describe('selectTrainingEvent', () => {
  it('chooses the only matching assigned event', () => {
    expect(selectTrainingEvent(['a', 'b'], ['b'])).toBe('b');
  });
  it('requires a choice when multiple events are plausible', () => {
    expect(selectTrainingEvent(['a', 'b'], ['a', 'b'])).toBeNull();
    expect(selectTrainingEvent(['a', 'b'], [])).toBeNull();
  });
  it('allows an unassigned participant when there is only one event', () => {
    expect(selectTrainingEvent(['a'], [])).toBe('a');
  });
  it('requires a session choice even when both sessions belong to one assigned event', () => {
    expect(selectTrainingCandidate([{ eventId: 'a', sessionId: 's1' }, { eventId: 'a', sessionId: 's2' }], ['a'])).toBeNull();
    expect(selectTrainingCandidate([{ eventId: 'a', sessionId: 's1' }], ['a'])).toEqual({ eventId: 'a', sessionId: 's1' });
  });
});

it('excludes earlier sessions, closed events, and events without training before using assignments', () => {
  const events = [
    { id: 'old-session', tanggal_tugas: '2026-12-20' },
    { id: 'closed-event', tanggal_tugas: '2026-12-13' },
    { id: 'no-training', tanggal_tugas: '2026-12-20', tanpa_latihan: true },
    { id: 'next-mass', tanggal_tugas: '2026-12-20' },
  ];
  const sessions = events.map(({ id }) => ({
    event_id: id, id: 'session-' + id, tanggal: '2026-12-18', jam: id === 'old-session' ? '08:00' : '18:00',
  }));
  const candidates = activeTrainingCandidates(events, sessions, new Date('2026-12-18T18:00:00+07:00'), 480);
  expect(candidates.map(candidate => candidate.eventId)).toEqual(['next-mass']);
  expect(selectTrainingCandidate(candidates, ['old-session'])?.eventId).toBe('next-mass');
});

it('keeps a Friday training session linked to its upcoming Sunday Mass', () => {
  const event = { id: 'next-sunday', tanggal_tugas: '2026-12-20', tanggal_latihan: '2026-12-18', latihan_times: ['18.00'] };
  const candidates = activeTrainingCandidates([event], [], new Date('2026-12-18T17:45:00+07:00'), 480);
  expect(candidates.map(candidate => candidate.eventId)).toEqual(['next-sunday']);
  expect(activeTrainingCandidates([{ ...event, latihan_hari_alt: '2026-12-18' }], [],
    new Date('2026-12-18T17:45:00+07:00'), 480)).toHaveLength(1);
});

it('admits only timed Misa Besar sessions for training QR, while keeping weekly sessions available for manual attendance', () => {
  const events = [
    { id: 'weekly', tanggal_tugas: '2026-12-20', is_misa_besar: false },
    { id: 'major-mass', tanggal_tugas: '2026-12-20', is_misa_besar: true },
    { id: 'major-without-session', tanggal_tugas: '2026-12-20', is_misa_besar: true, tanggal_latihan: '2026-12-18' },
  ];
  const sessions = ['weekly', 'major-mass'].map(id => ({
    id: `${id}-session`, event_id: id, tanggal: '2026-12-18', jam: '18.00',
  }));
  const scannedAt = new Date('2026-12-18T18:00:00+07:00');
  expect(activeTrainingCandidates(events, sessions, scannedAt, 18 * 60).map(candidate => candidate.eventId))
    .toEqual(['weekly', 'major-mass']);
  expect(activeTrainingQRCandidates(events, sessions, scannedAt).map(candidate => candidate.sessionId))
    .toEqual(['major-mass-session']);
  expect(activeTrainingQRCandidates(events, sessions, new Date('2026-12-18T14:00:00+07:00'))).toEqual([]);
});
