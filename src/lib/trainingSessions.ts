export interface TrainingSession {
  id: string;
  tanggal: string;
  jam: string | null;
  lokasi: string | null;
}

export function trainingSessions(event: {
  tanpa_latihan?: boolean | null;
  tanggal_latihan?: string | null;
  latihan_hari_alt?: string | null;
  latihan_times?: string[] | null;
  event_latihan?: TrainingSession[] | null;
}): TrainingSession[] {
  if (event.tanpa_latihan) return [];
  if (event.event_latihan?.length) {
    return [...event.event_latihan].sort((a, b) =>
      a.tanggal.localeCompare(b.tanggal) || (a.jam || '').localeCompare(b.jam || ''));
  }
  const sessions: TrainingSession[] = [];
  if (event.tanggal_latihan) sessions.push({
    id: 'legacy-primary', tanggal: event.tanggal_latihan,
    jam: event.latihan_times?.[0] || null, lokasi: null,
  });
  if (event.latihan_hari_alt && event.latihan_hari_alt !== event.tanggal_latihan) sessions.push({
    id: 'legacy-alternative', tanggal: event.latihan_hari_alt, jam: null, lokasi: null,
  });
  return sessions.sort((a, b) => a.tanggal.localeCompare(b.tanggal));
}
