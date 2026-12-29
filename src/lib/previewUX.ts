// Presentation only. Account permissions and slot checks stay on the server.
export function previewDesign(url:string, search:string) {
  return url.replace(/\/$/,'')==='https://joulumjfayvltaagjzeu.supabase.co'
    && new URLSearchParams(search).get('ui')!=='classic';
}

export function singleCurrentSlot<T extends {starts_at:string}>(slots:T[], now:number) {
  const active=slots.filter(slot=>{
    const elapsed=now-Date.parse(slot.starts_at);
    return elapsed>=-3600000 && elapsed<=10800000;
  });
  return active.length===1 ? active[0] : undefined;
}
