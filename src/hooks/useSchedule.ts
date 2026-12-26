import { useState, useEffect, useCallback } from 'react';
import { supabase as client } from '@/lib/supabase';
import { todayStr } from '@/lib/swapUtils';
import { assignmentAgenda, type AgendaAssignment } from '@/lib/assignmentAgenda';
import { fetchAllPages } from '@/lib/pagination';

const supabase = client as any;
type AgendaItem = ReturnType<typeof assignmentAgenda>[number] & { status?: string };

export function useSchedule(userId?: string) {
  const [data, setData] = useState<AgendaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    if (!userId) { setData([]); return; }
    setLoading(true);
    setError(false);
    try {
      const today = todayStr();
      const assignments = await fetchAllPages<AgendaAssignment>((from, to) => supabase
        .from('assignments')
        .select('id,slot_number,events!inner(id,nama_event,tanggal_tugas,perayaan,tipe_event,draft_note,jumlah_misa,tanpa_latihan,tanggal_latihan,latihan_hari_alt,latihan_times,event_latihan(id,tanggal,jam,lokasi))')
        .eq('user_id', userId).eq('events.is_draft', false).neq('events.status_event', 'Sudah_Lewat')
        .order('id').range(from, to));

      const agenda = assignments.flatMap(assignmentAgenda).filter(item => item.date >= today)
        .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99:99').localeCompare(b.time || '99:99') || a.id.localeCompare(b.id))
        .slice(0, 8);
      const eventIds = [...new Set(agenda.map(item => item.eventId))];
      const { data: scans, error: scanError } = eventIds.length ? await supabase.from('scan_records')
        .select('event_id,latihan_id,scan_type,is_anomaly,anomaly_review_status')
        .eq('user_id', userId).in('event_id', eventIds) : { data: [], error: null };
      setData(agenda.map(item => ({
        ...item, status: scanError ? undefined : (scans || []).some((row: any) =>
          row.event_id === item.eventId && (item.kind === 'Latihan' ? row.latihan_id === item.sessionId : row.scan_type.endsWith('tugas'))
          && (!row.is_anomaly || row.anomaly_review_status === 'approved')) ? 'Hadir' : 'Terjadwal',
      })));
    } catch {
      setData([]);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { void load(); }, [load]);
  return { data, loading, error, refetch: load };
}
