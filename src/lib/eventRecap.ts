import { getWeekEndFromStart } from './utils';

export function toEventRecapRow(row: any): any {
  return {
    ...row,
    week_end: getWeekEndFromStart(row.week_start),
    event_name: row.events?.perayaan || row.events?.nama_event || 'Acara',
    event_date: row.service_date || row.events?.tanggal_tugas || null,
  };
}

export function aggregateWeeklyPoints(rows: any[]): any[] {
  const weeks = new Map<string, { week_start: string; poin: number; kondisi: string | null; eventCount: number }>();
  for (const row of rows) {
    if (!row.week_start || row.poin == null) continue;
    const week = weeks.get(row.week_start);
    if (week) {
      week.poin += row.poin;
      week.eventCount += 1;
      week.kondisi = null;
    } else {
      weeks.set(row.week_start, { week_start: row.week_start, poin: row.poin, kondisi: row.kondisi, eventCount: 1 });
    }
  }
  return [...weeks.values()].sort((a, b) => b.week_start.localeCompare(a.week_start));
}
