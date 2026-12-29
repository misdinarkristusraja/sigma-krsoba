import { periodStart } from './servicePeriod';
import { fetchAllPages } from './pagination';
import { jakartaDate } from './jakartaDate';
import { massSlots, type ParsedSlotSchedule } from './swapUtils';

export interface RotationRules {
  juniorTimes: string[];
  allJuniorTimes?: boolean;
  limit: number;
  gapDays: number;
}

export const DUTY_PARTICIPANT_ROLES = ['Misdinar_Aktif', 'Misdinar_Retired', 'Pengurus'];
export const ROTATION_KEY = 'duty_rotation';
export const DEFAULT_ROTATION: RotationRules = { juniorTimes: ['06:00'], limit: 2, gapDays: 7 };
const WINDOW_DAYS = 28;
const DAY_MS = 86400000;

export function parseRotation(value: string | null | undefined): RotationRules {
  if (!value) return DEFAULT_ROTATION;
  const rules: RotationRules = JSON.parse(value);
  if (!rules || (rules.allJuniorTimes !== undefined && typeof rules.allJuniorTimes !== 'boolean') || !Array.isArray(rules.juniorTimes) || !rules.juniorTimes.length
    || !rules.juniorTimes.every(time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    || !Number.isInteger(rules.limit) || rules.limit < 1 || rules.limit > 28
    || !Number.isInteger(rules.gapDays) || rules.gapDays < 0 || rules.gapDays > 28) {
    throw new Error('Aturan rotasi tidak valid.');
  }
  return rules;
}

export interface Candidate { role?:string; status_jadwal?:string; leave?:{starts:string;ends:string}[]; id: string; created_at: string; nama_panggilan?: string; lingkungan?: string }
export interface DutyBooking { user_id: string; date: string; event_id?:string; draft?:boolean; time?:string; series?:string|null }

export function isJunior(createdAt: string, dutyDate: string): boolean {
  const created = new Date(createdAt);
  if (!Number.isFinite(+created)) return false;
  const [year, month, day] = jakartaDate(created).split('-').map(Number);
  const maxDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
  const anniversary = [year + 1, month, Math.min(day, maxDay)]
    .map(part => String(part).padStart(2, '0')).join('-');
  return dutyDate < anniversary;
}

function dayNumber(date: string): number {
  return Date.parse(date + 'T00:00:00Z') / DAY_MS;
}

export function assessDuty(member: Candidate, history: number[], slot: ParsedSlotSchedule, rules: RotationRules) {
  if ((member.role && !['Pengurus','Misdinar_Aktif'].includes(member.role)) || (member.status_jadwal!==undefined && member.status_jadwal!=='Siap_Bertugas')
      || member.leave?.some(l=>l.starts<=slot.tanggal && l.ends>=slot.tanggal)) return 'Cuti atau tidak siap';
  if (member.role!=='Pengurus' && !rules.allJuniorTimes && isJunior(member.created_at, slot.tanggal) && !rules.juniorTimes.includes(slot.jam.replace('.', ':'))) return 'Batas jam anggota baru';
  const day = dayNumber(slot.tanggal);
  history = history.filter(value => value >= dayNumber(periodStart(slot.tanggal)));
  if (history.some(booking => Math.abs(booking - day) < Math.max(1, rules.gapDays))) return 'Jarak tugas terlalu dekat';
  const nearby = history.filter(booking => Math.abs(booking - day) < WINDOW_DAYS);
  const sorted = [...nearby, day].sort((a, b) => a - b);
  if (sorted.some((start, i) => sorted[i + rules.limit] - start < WINDOW_DAYS)) return 'Batas 28 hari';
  return { last: Math.max(-Infinity, ...history.filter(booking => booking < day)), load: nearby.length };
}

export function dutyPriority(member:Candidate,history:number[],slot:ParsedSlotSchedule,rules:RotationRules) {
  const result=assessDuty(member,history,slot,rules);
  return typeof result==='string'?null:result;
}

export function indexDutyDates(bookings: DutyBooking[]) {
  const dates = new Map<string, number[]>();
  for (const booking of bookings) {
    const list = dates.get(booking.user_id) || [];
    list.push(dayNumber(booking.date));
    dates.set(booking.user_id, list);
  }
  return dates;
}

export function majorMassRotation(rotation: Awaited<ReturnType<typeof loadDutyRotation>>) {
  const members = new Map(rotation.members.map(member => [member.id, member]));
  const dates = indexDutyDates(rotation.bookings);
  return (id: string, date: string, time: string, pending: Set<string>) => {
    const member = members.get(id);
    if(!member || pending.size>=2 || pending.has(date))return null;
    const history=dates.get(id) || [];
    if(history.includes(dayNumber(date)))return null;
    // Major series have a separate cap. Preserve leave, readiness and time restrictions.
    const eligible=dutyPriority(member,[],{slot:1,tanggal:date,jam:time},rotation.rules);
    if(!eligible)return null;
    const past=history.filter(d=>d>=dayNumber(periodStart(date)) && d<dayNumber(date));
    return {last:Math.max(-Infinity,...past),load:past.filter(d=>dayNumber(date)-d<28).length};
  };
}

export function allocateDuties(
  members: Candidate[], slots: ParsedSlotSchedule[], bookings: DutyBooking[], rules: RotationRules, quota: number,
) {
  const owners = new Map<string,number>();
  const regular=bookings.filter(b=>!b.series);
  const dates=indexDutyDates(regular);
  const reserved=new Set(bookings.filter(b=>b.series).map(b=>b.user_id+'/'+b.date));
  const lastTime=new Map<string,DutyBooking>();
  for(const b of regular)if(b.time && b.date>(lastTime.get(b.user_id)?.date||''))lastTime.set(b.user_id,b);
  const options = slots.map(slot => {
    const candidates = members.flatMap(member => {
      if(reserved.has(member.id+'/'+slot.tanggal))return [];
      const last=lastTime.get(member.id);
      const repeat=Number(last && last.date>=periodStart(slot.tanggal) && last.time?.replace('.',':')===slot.jam.replace('.',':') || false);
      const priority = dutyPriority(member, dates.get(member.id) || [], slot, rules);
      return priority ? [{ id: member.id, repeat, ...priority }] : [];
    });
    candidates.sort((a, b) => a.last - b.last || a.load - b.load || a.repeat-b.repeat || a.id.localeCompare(b.id));
    return { slot, candidates };
  }).sort((a, b) => a.candidates.length - b.candidates.length || a.slot.slot - b.slot.slot);

  // Offer each service one position per round. Reassign only when a
  // constrained service needs a volunteer who can switch to another seat.
  const seats:typeof options=[];
  function match(index:number, seen:Set<string>):boolean {
    const candidates=seats[index].candidates;
    for(const candidate of candidates){
      if(!owners.has(candidate.id)){
        owners.set(candidate.id,index);
        return true;
      }
    }
    for(const candidate of candidates){
      if(seen.has(candidate.id))continue;
      seen.add(candidate.id);
      if(match(owners.get(candidate.id)!,seen)){
        owners.set(candidate.id,index);
        return true;
      }
    }
    return false;
  }
  const max=Math.max(0,...slots.map(s=>s.quota ?? quota));
  for(let round=0;round<max && owners.size<members.length;round++){
    for(const option of options){
      if(round >= (option.slot.quota ?? quota))continue;
      seats.push(option);
      match(seats.length-1,new Set());
    }
  }
  // Swap already selected people only if both qualify and fewer times repeat.
  const ranks=new Map(options.map(o=>[o,new Map(o.candidates.map(c=>[c.id,c.repeat]))]));
  for(const [id,i] of owners){
    const here=ranks.get(seats[i])!;
    if(!here.get(id))continue;
    for(const [other,j] of owners){
      const there=ranks.get(seats[j])!;
      if(there.get(id)===0 && here.get(other)===0){
        owners.set(id,j);owners.set(other,i);break;
      }
    }
  }
  return options.flatMap(option=>option.candidates
    .filter(c=>owners.has(c.id) && seats[owners.get(c.id)!]===option)
    .map((c,i)=>({user_id:c.id,slot_number:option.slot.slot,position:i+1})))
    .sort((a,b)=>a.slot_number-b.slot_number);
}

export async function loadDutyRotation(db: any) {
  const [settings, members, rows, leave] = await Promise.all([
    db.from('system_config').select('value').eq('key', ROTATION_KEY).maybeSingle(),
    fetchAllPages<Candidate>((from, to) => db.from('users').select('id, created_at, nama_panggilan, lingkungan, role, status_jadwal').eq('status', 'Active')
      .eq('is_suspended', false).eq('status_jadwal','Siap_Bertugas').in('role', ['Pengurus','Misdinar_Aktif']).order('id').range(from, to)),
    fetchAllPages<{ event_id:string; user_id: string; slot_number: number; events: Parameters<typeof massSlots>[0] }>((from, to) =>
      db.from('assignments')
        .select('id, event_id, user_id, slot_number, events!inner(tanggal_tugas, tipe_event, draft_note, jumlah_misa, is_draft, major_mass_series_id)')
        .order('id').range(from, to)),
    fetchAllPages<{user_id:string;starts:string;ends:string}>((a,b)=>db.from('duty_leave').select('id,user_id,starts,ends').order('id').range(a,b)),
  ]);
  if (settings.error) throw settings.error;
  const bookings: DutyBooking[] = rows.flatMap(row => {
    const draft=!!(row.events as { is_draft?: boolean }).is_draft;
    const slot = massSlots(row.events).find(entry => entry.slot === row.slot_number);
    return slot?.tanggal ? [{ user_id: row.user_id, date: slot.tanggal, event_id:row.event_id, draft,time:slot.jam,series:(row.events as {major_mass_series_id?:string}).major_mass_series_id }] : [];
  });
  return { rules: parseRotation(settings.data?.value), members:members
    .map(m=>({...m, leave:leave.filter(l=>l.user_id===m.id)})), bookings };
}
