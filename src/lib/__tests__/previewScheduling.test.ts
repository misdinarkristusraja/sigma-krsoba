import { describe, expect, it, vi } from 'vitest';
import { supabase } from '@/lib/supabase';
import { upcomingMasses } from '@/hooks/useEvents';
import { needsWeeklySlotReview } from '../swapUtils';

vi.mock('@/lib/supabase', () => ({ supabase: { from: vi.fn() } }));

describe('Preview scheduling regressions', () => {
  it('filters drafts before limiting upcoming Masses and uses the WIB day', () => {
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
    };
    vi.mocked(supabase.from).mockReturnValue(query as never);
    upcomingMasses(3, new Date('2026-12-31T17:10:00Z'));
    expect(query.gte).toHaveBeenCalledWith('tanggal_tugas', '2027-01-01');
    expect(query.eq).toHaveBeenCalledWith('is_draft', false);
    expect(query.eq.mock.invocationCallOrder[0]).toBeLessThan(query.limit.mock.invocationCallOrder[0]);
  });

  it('flags a Saturday anchor without dates instead of inventing a Friday Mass', () => {
    const event = { tipe_event: 'Mingguan', tanggal_tugas: '2026-12-12', jumlah_misa: 4 };
    expect(needsWeeklySlotReview(event)).toBe(true);
    expect(needsWeeklySlotReview({ ...event, tanggal_tugas: '2027-01-03' })).toBe(false);
    expect(needsWeeklySlotReview({ ...event, tipe_event: 'Misa_Khusus' })).toBe(false);
  });

  it('requires an explicit time and date when reducing the usual four Masses', () => {
    const event = { tipe_event: 'Mingguan', tanggal_tugas: '2027-01-03', jumlah_misa: 1 };
    expect(needsWeeklySlotReview(event)).toBe(true);
    expect(needsWeeklySlotReview({ ...event, draft_note: 'Jam: Slot 1: 06.00|2027-01-03' })).toBe(false);
  });
});
