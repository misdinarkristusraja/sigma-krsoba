import { jakartaDate } from './jakartaDate';

export const SCAN_BEFORE_MIN = 60;
export const SCAN_AFTER_MIN = 180;

type TrainingEvent = {
  id: string;
  tanggal_tugas: string;
  tanggal_latihan?: string | null;
  latihan_times?: string[] | null;
  event_latihan?: { id: string }[] | null;
  tanpa_latihan?: boolean;
  is_misa_besar?: boolean;
  min_sesi_latihan?: number;
};

type Session = { id: string; event_id: string; tanggal: string; jam: string | null };

export function scanTimeMinutes(time: string | null | undefined) {
  const match = time?.match(/^([01]?\d|2[0-3])[.:]([0-5]\d)(?::[0-5]\d)?$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function activeTrainingCandidates<T extends TrainingEvent>(
  events: T[], sessions: Session[], scannedAt: Date, defaultMinute: number,
) {
  const today = jakartaDate(scannedAt);
  const wib = new Date(+scannedAt + 7 * 3600000);
  const current = wib.getUTCHours() * 60 + wib.getUTCMinutes();
  const inWindow = (start: number) => current >= start - SCAN_BEFORE_MIN && current <= start + SCAN_AFTER_MIN;

  return events.flatMap(event => {
    if (event.tanpa_latihan || event.tanggal_tugas < today || (event.tanggal_tugas === today && current >= 1439)) return [];
    const todaySessions = sessions.filter(session => session.event_id === event.id && session.tanggal === today);
    if (todaySessions.length) {
      return todaySessions.flatMap(session => {
        const start = scanTimeMinutes(session.jam);
        return start !== null && inWindow(start) ? [{ eventId: event.id, sessionId: session.id as string | null, event, jam: session.jam }] : [];
      });
    }
    if (event.event_latihan?.length || event.is_misa_besar || (event.min_sesi_latihan ?? 1) > 1
      || event.tanggal_latihan !== today || !inWindow(scanTimeMinutes(event.latihan_times?.[0]) ?? defaultMinute)) return [];
    return [{ eventId: event.id, sessionId: null, event, jam: event.latihan_times?.[0] ?? null }];
  });
}

export function activeTrainingQRCandidates<T extends TrainingEvent>(events: T[], sessions: Session[], scannedAt: Date) {
  return activeTrainingCandidates(events.filter(event => event.is_misa_besar === true), sessions, scannedAt, 0)
    .filter(candidate => candidate.sessionId !== null);
}

export function selectTrainingEvent(candidateIds: string[], assignedIds: string[]): string | null {
  const assigned = candidateIds.filter(id => assignedIds.includes(id));
  if (assigned.length === 1) return assigned[0];
  if (assigned.length === 0 && candidateIds.length === 1) return candidateIds[0];
  return null;
}
export function selectTrainingCandidate<T extends {eventId: string; sessionId: string | null}>(candidates: T[], assignedIds: string[]): T | null {
  const assigned = candidates.filter(candidate => assignedIds.includes(candidate.eventId));
  if (assigned.length === 1) return assigned[0];
  if (assigned.length === 0 && candidates.length === 1) return candidates[0];
  return null;
}
