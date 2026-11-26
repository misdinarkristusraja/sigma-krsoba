import { describe, expect, it } from 'vitest';
import { isAuthorizedCronRequest } from '../../../supabase/functions/cron-rekap/authorization';

describe('cron request authorization', () => {
  it('accepts only the configured service-role bearer token', () => {
    expect(isAuthorizedCronRequest('Bearer secret', 'secret')).toBe(true);
    expect(isAuthorizedCronRequest('Bearer other', 'secret')).toBe(false);
    expect(isAuthorizedCronRequest('Bearer ', 'secret')).toBe(false);
    expect(isAuthorizedCronRequest(null, 'secret')).toBe(false);
    expect(isAuthorizedCronRequest('Bearer secret', undefined)).toBe(false);
  });
});
