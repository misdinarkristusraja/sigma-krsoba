import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  MajorMassMember,
  MajorMassRules,
  MajorMassAllocationResult,
} from '@/types/majorMass';
import { calculateMemberScore, isSeniorMember } from './majorMassEngine';
import { serializeMassSlots } from './swapUtils';
import { DUTY_PARTICIPANT_ROLES } from './dutyRotation';
import { fetchAllPages } from './pagination';

/**
 * Fetches active members pool and aggregates K-score data within evaluation range.
 */
export async function fetchMajorMassPoolAndScores(
  supabase: SupabaseClient | any,
  rules: MajorMassRules
): Promise<MajorMassMember[]> {
  // 1. Fetch active misdinar
  const { data: users, error: userError } = await supabase
    .from('users')
    .select('id, nickname, nama_lengkap, nama_panggilan, pendidikan, lingkungan')
    .eq('status', 'Active')
    .eq('is_suspended', false).eq('status_jadwal','Siap_Bertugas')
    .in('role', DUTY_PARTICIPANT_ROLES.filter(r=>r!=='Misdinar_Retired'));

  if (userError) throw userError;
  if (!users || users.length === 0) return [];

  // Fetch event results by the actual date of the duty.
  const rekapData = await fetchAllPages<any>((from, to) => supabase
    .from('rekap_poin_acara').select('user_id,poin,kondisi,is_hadir_tugas,is_dijadwalkan,is_final,is_hadir_latihan,sessions_required,service_date,events!inner(is_draft,is_misa_besar)')
    .eq('events.is_draft',false).gte('service_date', rules.evalStartDate).lte('service_date', rules.evalEndDate)
    .order('event_id').order('user_id').range(from, to));

  // Aggregate per user
  const pointsMap: Record<string, number> = {};
  const k6CountMap: Record<string, number> = {};
  const dutyCountMap: Record<string, number> = {};

  users.forEach((u: any) => {
    pointsMap[u.id] = 0;
    k6CountMap[u.id] = 0;
    dutyCountMap[u.id] = 0;
  });

  (rekapData || []).forEach((r: any) => {
    if (pointsMap[r.user_id] !== undefined) {
      pointsMap[r.user_id] += r.poin || 0;
      if (r.kondisi === 'K6') {
        k6CountMap[r.user_id] += 1;
      }
    }
  });

  for (const r of rekapData) {
    if (r.is_hadir_tugas && dutyCountMap[r.user_id] !== undefined) dutyCountMap[r.user_id]++;
  }

  const verified=rekapData.filter(r=>r.is_final===true);
  const stats=users.map((u:any)=>{
    const rows=verified.filter(r=>r.user_id===u.id);
    const served=rows.filter(r=>r.is_hadir_tugas);
    const scheduled=rows.filter(r=>r.is_dijadwalkan && r.kondisi!=='K5');
    const training=rows.filter(r=>r.is_dijadwalkan && r.sessions_required>0 && r.kondisi!=='K5');
    return {u,served:served.length,rate:scheduled.filter(r=>r.is_hadir_tugas).length/(scheduled.length||1),
      practice:training.filter(r=>r.is_hadir_latihan).length/(training.length||1),
      major:served.filter(r=>r.events?.is_misa_besar).length,scheduled:scheduled.length,
      k6:rows.filter(r=>r.kondisi==='K6').length};
  });
  const max=(key:'served'|'major'|'scheduled')=>Math.max(1,...stats.map((s:any)=>s[key]));
  const serviceMax=max('served'),majorMax=max('major'),scheduledMax=max('scheduled');
  return stats.map(({u,served,rate,practice,major,scheduled,k6}:any): MajorMassMember => {
    const parts=[served/serviceMax,rate,practice,major/majorMax,1-scheduled/scheduledMax];
    const kScore = rules.weights ? Math.round(100*rules.weights.reduce((n,w,i)=>n+w*parts[i],0))/100 : calculateMemberScore({
      rekapPoints: pointsMap[u.id] || 0,
      hadirTugasCount: dutyCountMap[u.id] || 0,
      k6Count: k6CountMap[u.id] || 0,
      k6PenaltyWeight: rules.k6PenaltyWeight,
    });

    return {
      id: u.id,
      nickname: u.nickname || u.nama_panggilan || '',
      nama_lengkap: u.nama_lengkap || '',
      nama_panggilan: u.nama_panggilan || '',
      pendidikan: u.pendidikan,
      lingkungan: u.lingkungan,
      kScore,
      totalHadirTugas: rules.weights ? served : dutyCountMap[u.id] || 0,
      k6Count: rules.weights ? k6 : k6CountMap[u.id] || 0,
      isSenior: isSeniorMember(u.pendidikan),
    };
  });
}

/**
 * Persists the allocated Major Mass series as events and assignments into Supabase.
 */
export async function persistMajorMassSeries(
  supabase: SupabaseClient | any,
  allocation: MajorMassAllocationResult,
  rules: MajorMassRules,
  isDraft: boolean = true,
  requestId?: string
): Promise<string[]> {
  const slots = allocation.slots.map(({ config, assigned }) => {
    const schedule = serializeMassSlots([{ slot: 1, tanggal: config.date, jam: config.time }]);
    const sessions = config.sessions ?? (config.rehearsalDate || config.rehearsalTime ? [{
      tanggal: config.rehearsalDate, jam: config.rehearsalTime, catatan: config.rehearsalNotes,
    }] : []);
    if (sessions.some(session => !session.tanggal || !session.jam || session.tanggal > config.date)) {
      throw new Error(`Lengkapi tanggal dan jam latihan sebelum atau pada hari tugas: ${config.name}.`);
    }
    return {
      name: config.name.trim(), date: config.date, schedule, quota: config.quota,
      color: config.color || 'Putih', sessions,
      min_sessions: config.minSessions ?? 1, pic_user_id: config.picUserId || null,
      users: assigned.map(booking => booking.member.id),
    };
  });
  const { data, error } = await supabase.rpc('save_major_mass_series', {
    p_name: rules.seriesName.trim(), p_type: rules.seriesType, p_slots: slots, p_publish: !isDraft, p_request_id: requestId,
  });
  if (error) throw error;
  if (!data?.event_ids?.length) throw new Error('Rangkaian belum tersimpan.');
  return data.event_ids;
}
