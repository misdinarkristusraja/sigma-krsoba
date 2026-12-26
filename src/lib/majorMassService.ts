import { SupabaseClient } from '@supabase/supabase-js';
import {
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
    .eq('is_suspended', false)
    .in('role', DUTY_PARTICIPANT_ROLES);

  if (userError) throw userError;
  if (!users || users.length === 0) return [];

  // Fetch event results by the actual date of the duty.
  const rekapData = await fetchAllPages<any>((from, to) => supabase
    .from('rekap_poin_acara').select('user_id, poin, kondisi, events!inner(tanggal_tugas)')
    .gte('events.tanggal_tugas', rules.evalStartDate).lte('events.tanggal_tugas', rules.evalEndDate)
    .order('event_id').order('user_id').range(from, to));

  // 3. Fetch scan records for duty attendance count
  const scanData = await fetchAllPages<any>((from, to) => supabase
    .from('scan_records').select('user_id, scan_type')
    .in('scan_type', ['tugas', 'walkin_tugas'])
    .gte('timestamp', `${rules.evalStartDate}T00:00:00+07:00`)
    .lte('timestamp', `${rules.evalEndDate}T23:59:59.999+07:00`)
    .order('id').range(from, to));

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

  (scanData || []).forEach((s: any) => {
    if (dutyCountMap[s.user_id] !== undefined) {
      dutyCountMap[s.user_id] += 1;
    }
  });

  return users.map((u: any): MajorMassMember => {
    const kScore = calculateMemberScore({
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
      totalHadirTugas: dutyCountMap[u.id] || 0,
      k6Count: k6CountMap[u.id] || 0,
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
