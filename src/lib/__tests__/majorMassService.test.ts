import { describe, it, expect, vi } from 'vitest';
import {
  fetchMajorMassPoolAndScores,
  persistMajorMassSeries,
} from '../majorMassService';
import { MajorMassRules, MajorMassAllocationResult } from '@/types/majorMass';

describe('majorMassService', () => {
  it('aggregates user pool with rekap points, presence count, and K6 count', async () => {
    const mockUsers = [
      { id: 'u1', nickname: 'Alice', nama_lengkap: 'Alice A', nama_panggilan: 'Alice', pendidikan: 'SMA', lingkungan: 'L1' },
      { id: 'u2', nickname: 'Bob', nama_lengkap: 'Bob B', nama_panggilan: 'Bob', pendidikan: 'SMP', lingkungan: 'L2' },
    ];

    const mockRekap = [
      { user_id: 'u1', is_hadir_tugas:true,poin: 15, kondisi: 'K2a' },
      { user_id: 'u1', is_hadir_tugas:true,poin: 5, kondisi: 'K1' },
      { user_id: 'u2', is_hadir_tugas:false,poin: -1, kondisi: 'K6' },
    ];

    const mockScans = [
      { user_id: 'u1', scan_type: 'tugas' },
      { user_id: 'u1', scan_type: 'walkin_tugas' },
      { user_id: 'u2', scan_type: 'tugas' },
    ];

    const mockSupabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'users') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            in: vi.fn().mockResolvedValue({ data: mockUsers, error: null }),
          };
        }
        if (table === 'rekap_poin_acara') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnThis(),
            range: vi.fn().mockResolvedValue({ data: mockRekap, error: null }),
          };
        }
        if (table === 'scan_records') {
          return {
            select: vi.fn().mockReturnThis(),
            in: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            gte: vi.fn().mockReturnThis(),
            lte: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnThis(),
            range: vi.fn().mockResolvedValue({ data: mockScans, error: null }),
          };
        }
        return {};
      }),
    };

    const rules: MajorMassRules = {
      seriesType: 'natal',
      seriesName: 'Natal 2026',
      evalStartDate: '2026-06-01',
      evalEndDate: '2026-12-01',
      maxDutyPerMember: 1,
      balanceSeniorJunior: true,
      seniorRatio: 0.5,
      k6PenaltyWeight: 5,
      avoidConsecutiveDays: false,
    };

    const members = await fetchMajorMassPoolAndScores(mockSupabase, rules);
    const verified=mockRekap.map(r=>({...r,is_final:true,is_dijadwalkan:true,sessions_required:1,is_hadir_latihan:r.user_id==='u1',events:{is_misa_besar:true}}));
    mockRekap.splice(0,mockRekap.length,...verified);
    mockRekap.push({user_id:'u2',is_hadir_tugas:true,poin:99,kondisi:'K1'});
    const weighted=await fetchMajorMassPoolAndScores(mockSupabase,{...rules,weights:[35,30,20,10,5]});
    expect(weighted.find(m=>m.id==='u1')?.kScore).toBe(95);
    expect(weighted.find(m=>m.id==='u2')?.totalHadirTugas).toBe(0);
    expect(weighted.find(m=>m.id==='u2')?.kScore).toBe(2.5);

    expect(members.length).toBe(2);
    const u1 = members.find(m => m.id === 'u1')!;
    const u2 = members.find(m => m.id === 'u2')!;

    // u1: poin (15+5=20) + hadirTugas (2) - K6 (0*5) = 22, isSenior: true
    expect(u1.kScore).toBe(22);
    expect(u1.totalHadirTugas).toBe(2);
    expect(u1.isSenior).toBe(true);

    // A raw scan without verified duty cannot add a point.
    expect(u2.totalHadirTugas).toBe(0);
    expect(u2.kScore).toBe(-6);
    expect(u2.k6Count).toBe(1);
    expect(u2.isSenior).toBe(false);
  });

  it('persists events and assignments in batch into Supabase', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { event_ids: ['ev-1'] }, error: null });
    const mockSupabase = { rpc };

    const allocation: MajorMassAllocationResult = {
      slots: [
        {
          config: {
            id: 's1',
            name: 'Malam Natal 1',
            date: '2026-12-24',
            time: '17:00',
            quota: 2,
            priorityRank: 1,
            rehearsalDate: '2026-12-22',
            rehearsalTime: '18:00',
            rehearsalNotes: 'Gladi bersih pakaian liturgi',
          },
          assigned: [
            {
              slotId: 's1',
              member: { id: 'u1', nickname: 'Alice', nama_lengkap: 'Alice', nama_panggilan: 'A', kScore: 20, totalHadirTugas: 5, k6Count: 0, isSenior: true },
              position: 1,
              dutyIndex: 1,
            },
            {
              slotId: 's1',
              member: { id: 'u2', nickname: 'Bob', nama_lengkap: 'Bob', nama_panggilan: 'B', kScore: 18, totalHadirTugas: 4, k6Count: 0, isSenior: false },
              position: 2,
              dutyIndex: 1,
            },
          ],
        },
      ],
      unassignedMembers: [],
      warnings: [],
    };

    const rules: MajorMassRules = {
      seriesType: 'natal',
      seriesName: 'Natal 2026',
      evalStartDate: '2026-06-01',
      evalEndDate: '2026-12-01',
      maxDutyPerMember: 1,
      balanceSeniorJunior: true,
      seniorRatio: 0.5,
      k6PenaltyWeight: 5,
      avoidConsecutiveDays: false,
    };

    const eventIds = await persistMajorMassSeries(mockSupabase, allocation, rules, true);

    expect(eventIds).toEqual(['ev-1']);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('save_major_mass_series', {
      p_name: 'Natal 2026', p_type: 'natal', p_publish: false, p_request_id: undefined,
      p_slots: [expect.objectContaining({
        name: 'Malam Natal 1', users: ['u1', 'u2'],
        sessions: [{ tanggal: '2026-12-22', jam: '18:00', catatan: 'Gladi bersih pakaian liturgi' }],
      })],
    });
  });
});
