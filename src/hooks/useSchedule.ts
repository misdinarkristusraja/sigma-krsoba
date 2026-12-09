import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { effectiveDate, todayStr } from '@/lib/swapUtils';

interface ScheduleAssignment {
  id: string;
  slot_number: number;
  events: {
    nama_event: string;
    tanggal_tugas: string;
    perayaan?: string;
    tipe_event: string;
    draft_note?: string;
  } | null;
}

export function useSchedule(userId?: string) {
  const [data,    setData]    = useState<ScheduleAssignment[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    const today = todayStr();
    const { data: rows } = await supabase
      .from('assignments')
      .select('id, slot_number, events!inner(nama_event, tanggal_tugas, perayaan, tipe_event, draft_note)')
      .eq('user_id', userId)
      .gte('events.tanggal_tugas', today)
      .eq('events.is_draft', false)
      .limit(50);

    const filtered = (rows || [])
      .filter((d: any) => {
        if (!d.events || d.events.tipe_event === 'Misa_Harian') return false;
        const eff = effectiveDate(d.events.tanggal_tugas, d.slot_number, d.events.tipe_event, d.events.draft_note);
        return !!(eff && eff >= today);
      })
      .sort((a: any, b: any) => {
        const effA = effectiveDate(a.events?.tanggal_tugas, a.slot_number, a.events?.tipe_event, a.events?.draft_note) || '';
        const effB = effectiveDate(b.events?.tanggal_tugas, b.slot_number, b.events?.tipe_event, b.events?.draft_note) || '';
        return effA.localeCompare(effB);
      })
      .slice(0, 6);
    setData(filtered as ScheduleAssignment[]);
    setLoading(false);
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  return { data, loading, refetch: load };
}
