import { describe, expect, it } from 'vitest';
import { selectTrainingEvent, selectTrainingCandidate } from '../trainingSelection';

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
