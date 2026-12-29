import {weeklyNote,type DraftWeek} from '@/lib/weeklyDraft';
import { useState, useCallback } from 'react';
import { supabase as supabaseTyped } from '@/lib/supabase';
const supabase = supabaseTyped as any;
import { getLiturgiMinggu as getStaticLiturgi, getLiturgiByMonth } from '@/lib/liturgiData2026';
import { getWeekends } from '@/lib/utils';
import { fetchGcatholicMonth } from '@/lib/gcatholicUtils';
import { allocateDuties, isJunior, loadDutyRotation } from '@/lib/dutyRotation';
import { massSlots, todayStr } from '@/lib/swapUtils';
import { periodStart } from '@/lib/servicePeriod';
import toast from 'react-hot-toast';

const PETUGAS_PER_SLOT = 8;

// ── Liturgi fetcher (static 2026, gcatholic fallback) ──────────────
async function fetchLiturgi(year: number, month: number) {
  if (year === 2026) return getLiturgiByMonth(year, month);
  const map = await fetchGcatholicMonth(year, month, supabase);
  return Array.from(map.values());
}

// ── Monitor data types ─────────────────────────────────────────────
export interface MonitorStats {
  members: {
    id: string;
    nama_panggilan: string;
    lingkungan?: string;
    junior: boolean;
    role?:string;
    draftCount:number;
    lastDate: string | null;
    countThisMonth: number;
  }[];
  totalSlotsMonth: number;
  filledSlots: number;
}

export function useAutoAssign(year: number, month: number, onDone: () => void) {
  const [generating,  setGenerating]  = useState(false);
  const [monitorData, setMonitorData] = useState<MonitorStats | null>(null);
  const [monitorLoad, setMonitorLoad] = useState(false);

  const generate = useCallback(async (plan?:DraftWeek[]) => {
    setGenerating(true);
    const tid = 'gen';
    try {
      toast.loading('Mengambil kalender liturgi...', { id: tid });
      const liturgyData = await fetchLiturgi(year, month);

      if (year === 2026) {
        toast.loading(`✅ Data liturgi dari jadwal paroki (${liturgyData.length} entri). Menghitung...`, { id: tid });
      } else if (liturgyData.length === 0) {
        toast.loading('⚠️ Data liturgi tidak tersedia — nama diisi manual', { id: tid });
      } else {
        toast.loading(`✅ ${liturgyData.length} entri liturgi. Menghitung jadwal...`, { id: tid });
      }

      const { members, bookings, rules } = await loadDutyRotation(supabase);
      if (!members?.length) throw new Error('Tidak ada anggota aktif');
      const weekends = getWeekends(year, month);
      const chosen=new Map(plan?.map(w=>[w.sunday,w]));
      if(plan)for(const week of plan)weeklyNote(week,todayStr());
      let created = 0;
      let vacancies = 0;

      for (const wk of weekends) {
        const custom=chosen.get(wk.sunday);
        if (plan ? !custom : wk.saturday < todayStr()) continue;
        const liturgiMinggu = year === 2026
          ? getStaticLiturgi(wk.sunday)
          : (liturgyData.find((l: any) => l.date === wk.sunday && l.isMinggu) || null);
        const eventName    = liturgiMinggu?.name  || 'Misa Mingguan';
        const warnaLiturgi = liturgiMinggu?.color || 'Hijau';

        const { data: existing, error: existingError } = await supabase.from('events')
          .select('id').eq('tanggal_tugas', wk.sunday)
          .eq('tipe_event','Mingguan').limit(1);
        if (existingError) throw existingError;
        if (existing?.length) continue;

        const { data: ev, error: evErr } = await supabase.from('events').insert({
          nama_event:        eventName.toUpperCase(),
          tipe_event:        'Mingguan',
          tanggal_tugas:     wk.sunday,
          perayaan:          eventName,
          warna_liturgi:     warnaLiturgi,
          jumlah_misa:       custom?.slots.length ?? 4,
          ...(custom ? {draft_note:weeklyNote(custom,todayStr())} : {}),
          status_event:      'Akan_Datang',
          is_draft:          true,
          gcatholic_fetched: liturgyData.length > 0,
        }).select().single();
        if (evErr) throw evErr;

        const slots = massSlots(ev);
        const assignments = allocateDuties(members, slots, bookings, rules, PETUGAS_PER_SLOT);
        if (assignments.length) {
          const { error } = await supabase.from('assignments').insert(assignments.map(row => ({ ...row, event_id: ev.id })));
          if (error) {
            const { error: cleanupError } = await supabase.from('events').delete().eq('id', ev.id).eq('is_draft', true);
            if (cleanupError) throw new Error('Penugasan gagal dan draft perlu diperiksa: ' + cleanupError.message);
            throw error;
          }
        }
        for (const row of assignments) {
          const slot = slots.find(entry => entry.slot === row.slot_number)!;
          bookings.push({ user_id: row.user_id, date: slot.tanggal, time:slot.jam });
        }
        vacancies += slots.length * PETUGAS_PER_SLOT - assignments.length;
        created++;
      }

      toast.success(
        created > 0
          ? `✅ ${created} draft dibuat. Posisi kosong: ${vacancies}.`
          : 'Semua jadwal bulan ini sudah ada.',
        { id: tid, duration: 6000 }
      );
      onDone();
    } catch (err: any) {
      toast.error('Gagal: ' + err.message, { id: tid });
      onDone();
    } finally {
      setGenerating(false);
    }
  }, [year, month, onDone]);

  const loadMonitor = useCallback(async () => {
    setMonitorLoad(true);
    try {
      const { members, bookings } = await loadDutyRotation(supabase);
      const today = todayStr();
      const monthPrefix = year + '-' + String(month).padStart(2, '0');
      const lastDay = new Date(year, month, 0).getDate();
      const { data, error } = await supabase.from('events')
        .select('tanggal_tugas, tipe_event, draft_note, jumlah_misa, jumlah_petugas, assignments(slot_number)')
        .gte('tanggal_tugas', monthPrefix + '-01').lte('tanggal_tugas', monthPrefix + '-' + lastDay)
        .in('tipe_event', ['Mingguan', 'Jumper', 'Sabtu_Imam', 'Misa_Khusus']);
      if (error) throw error;
      const byMember = new Map<string, string[]>();
      const drafts=new Map<string,number>();
      for (const { user_id, date, draft } of bookings) {
        if(draft){
          if(date.startsWith(monthPrefix))drafts.set(user_id,(drafts.get(user_id)||0)+1);
          continue;
        }
        if (date < periodStart(monthPrefix + '-01')) continue;
        const dates = byMember.get(user_id) || [];
        dates.push(date);
        byMember.set(user_id, dates);
      }
      let totalSlotsMonth = 0;
      let filledSlots = 0;
      for (const event of data || []) {
        for (const slot of massSlots(event)) {
          const quota = slot.quota ?? event.jumlah_petugas ?? PETUGAS_PER_SLOT;
          totalSlotsMonth += quota;
          filledSlots += Math.min(quota, event.assignments.filter((row: any) => row.slot_number === slot.slot).length);
        }
      }
      setMonitorData({
        totalSlotsMonth,
        filledSlots,
        members: members.map(member => {
          const dates = byMember.get(member.id) || [];
          return {
            ...member,
            nama_panggilan: member.nama_panggilan || '',
            junior: member.role==='Misdinar_Aktif' && isJunior(member.created_at, monthPrefix+'-01'),
            draftCount:drafts.get(member.id) || 0,
            lastDate: dates.filter(date => date < today).sort().pop() || null,
            countThisMonth: dates.filter(date => date.startsWith(monthPrefix)).length,
          };
        }).sort((a, b) => (a.lastDate || '').localeCompare(b.lastDate || '')
          || a.countThisMonth - b.countThisMonth || a.id.localeCompare(b.id)),
      });
    } catch (err: any) {
      toast.error('Gagal memuat riwayat jadwal: ' + err.message);
    } finally {
      setMonitorLoad(false);
    }
  }, [year, month]);

  return { generating, generate, monitorData, monitorLoad, loadMonitor };
}
