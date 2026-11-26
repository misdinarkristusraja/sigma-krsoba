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
