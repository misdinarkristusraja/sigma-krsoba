export function scanIdentityMatches(qrMyid: string, memberMyid: string): boolean {
  return Boolean(qrMyid && memberMyid && qrMyid.toUpperCase() === memberMyid.toUpperCase());
}
