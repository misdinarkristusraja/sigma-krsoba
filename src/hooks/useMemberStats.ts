import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { aggregateWeeklyPoints } from '@/lib/eventRecap';
import { getWeekStartFromDate } from '@/lib/utils';
import { periodStart } from '@/lib/servicePeriod';
import { jakartaDate } from '@/lib/jakartaDate';
import toast from 'react-hot-toast';

interface WeeklyRecord {
  poin: number;
  kondisi: string | null;
  week_start: string;
  eventCount: number;
}

interface MemberStats {
  totalPoin: number;
  thisWeek: WeeklyRecord | null;
  history: WeeklyRecord[];
}

export function useMemberStats(userId?: string) {
  const [data,    setData]    = useState<MemberStats>({ totalPoin: 0, thisWeek: null, history: [] });
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const rows: any[] = [];
      const pageSize = 1000;
      for (let offset = 0; ; offset += pageSize) {
        const { data: page, error } = await (supabase as any).from('rekap_poin_acara')
          .select('poin, kondisi, week_start, service_date, events!inner(is_draft)').eq('user_id', userId)
          .eq('events.is_draft', false).gte('service_date', periodStart())
          .order('week_start', { ascending: false }).order('event_id').range(offset, offset + pageSize - 1);
        if (error) throw error;
        rows.push(...(page || []));
        if (!page || page.length < pageSize) break;
      }
      const { data: bonusRows, error } = await supabase.from('poin_bonus').select('poin').gte('tanggal', periodStart()).eq('user_id', userId);
      if (error) throw error;
      const weeks = aggregateWeeklyPoints(rows);
      const bonusTotal = (bonusRows || []).reduce((s: number, r: any) => s + (r.poin || 0), 0);
      const currentWeek = getWeekStartFromDate(jakartaDate(new Date()));
      setData({ totalPoin: weeks.reduce((s, r) => s + r.poin, 0) + bonusTotal, thisWeek: weeks.find(r => r.week_start === currentWeek) || null, history: weeks.slice(0, 8) });
    } catch {
      toast.error('Gagal memuat statistik poin.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  return { data, loading, refetch: load };
}
