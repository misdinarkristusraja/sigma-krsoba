import { describe, expect, it } from 'vitest';
import { jakartaDate, nextDate, jakartaLocalToISO } from '../jakartaDate';

describe('Jakarta scan dates', () => {
  it('uses WIB near UTC midnight independently of the device timezone', () => {
    expect(jakartaDate(new Date('2026-09-03T17:30:00Z'))).toBe('2026-09-04');
    expect(nextDate('2026-12-31')).toBe('2027-01-01');
  });
  it('converts a manually entered WIB time exactly once', () => {
    expect(jakartaLocalToISO('2026-09-04T19:00')).toBe('2026-09-04T12:00:00.000Z');
  });
});
