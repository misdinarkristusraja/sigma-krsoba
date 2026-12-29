interface Evidence {
  is_hadir_tugas:boolean;
  is_hadir_latihan:boolean;
  is_dijadwalkan:boolean;
  is_walk_in:boolean;
  kondisi:string|null;
}
export function attendanceSummary(rows:Evidence[]){
  const duties=rows.filter(r=>r.is_hadir_tugas);
  const scheduled=rows.filter(r=>r.is_dijadwalkan);
  const obligations=scheduled.filter(r=>r.kondisi!=='K5' && (r.is_hadir_tugas || !!r.kondisi));
  const fulfilled=obligations.filter(r=>r.is_hadir_tugas).length;
  return {
    assigned:scheduled.length,
    duties:duties.length,
    trainings:rows.filter(r=>r.is_hadir_latihan).length,
    walkIns:duties.filter(r=>r.is_walk_in).length,
    rate:obligations.length ? Math.round(fulfilled*100/obligations.length):null,
    unresolved:scheduled.filter(r=>!r.is_hadir_tugas && !r.kondisi).length,
  };
}
