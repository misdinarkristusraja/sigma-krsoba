import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import type { Event } from '@/types';
import { jakartaDate } from '@/lib/jakartaDate';

export function upcomingMasses(limit: number, now = new Date()) {
  return supabase.from('events')
    .select('id, nama_event, tipe_event, tanggal_tugas, tanggal_latihan, perayaan, warna_liturgi, status_event')
    .eq('is_draft', false)
    .gte('tanggal_tugas', jakartaDate(now))
    .in('status_event', ['Akan_Datang', 'Berlangsung'])
    .order('tanggal_tugas')
    .order('id')
    .limit(limit);
}

export function useEvents(limit = 3) {
  const [data,    setData]    = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);

  useEffect(() => {
    upcomingMasses(limit)
      .then(({ data: rows, error: err }) => {
        if (err) setError(err.message);
        else setData((rows as Event[]) || []);
        setLoading(false);
      });
  }, [limit]);

  return { data, loading, error };
}
