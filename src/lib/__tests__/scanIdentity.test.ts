import { describe, expect, it } from 'vitest';
import { scanIdentityMatches } from '../scanIdentity';

describe('scanIdentityMatches', () => {
  it('requires a matching nonempty MyID for QR scans', () => {
    expect(scanIdentityMatches('abc123', 'ABC123')).toBe(true);
    expect(scanIdentityMatches('ABC123', 'OTHER')).toBe(false);
    expect(scanIdentityMatches('', 'ABC123')).toBe(false);
    expect(scanIdentityMatches('', '')).toBe(false);
  });
});
