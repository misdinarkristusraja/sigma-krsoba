import { massSlots } from './swapUtils';
import { trainingSessions } from './trainingSessions';

type AgendaEvent = Parameters<typeof trainingSessions>[0] & Parameters<typeof massSlots>[0] & {
  id: string;
  nama_event: string;
  perayaan?: string | null;
};
export type AgendaAssignment = { id: string; slot_number: number; events: AgendaEvent | null };

export function assignmentAgenda(assignment: AgendaAssignment) {
  const event = assignment.events;
  if (!event) return [];
  const name = event.perayaan || event.nama_event;
  const slot = massSlots(event).find(item => item.slot === assignment.slot_number);
  const duty = slot ? [{
    id: assignment.id, eventId: event.id, name, kind: 'Tugas' as const, date: slot.tanggal,
    time: slot.jam.replace('.', ':'), location: null, sessionId: null,
  }] : [];
  return [...duty, ...trainingSessions(event).map(session => ({
    id: event.id + ':' + session.id, eventId: event.id, name, kind: 'Latihan' as const,
    date: session.tanggal, time: session.jam?.replace('.', ':') || null,
    location: session.lokasi, sessionId: session.id,
  }))];
}
