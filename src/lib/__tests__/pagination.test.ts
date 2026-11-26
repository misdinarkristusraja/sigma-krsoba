import { describe, expect, it } from 'vitest';
import { fetchAllPages } from '../pagination';

describe('fetchAllPages', () => {
  it('retrieves every page rather than silently truncating at 1000 rows', async () => {
    const values = Array.from({ length: 1002 }, (_, i) => i);
    expect(await fetchAllPages(async (from, to) => ({ data: values.slice(from, to + 1), error: null }))).toHaveLength(1002);
  });
  it('propagates page errors instead of returning an incomplete result', async () => {
    await expect(fetchAllPages(async () => ({ data: null, error: new Error('network') }))).rejects.toThrow('network');
  });
});
