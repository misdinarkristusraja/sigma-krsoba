import { RefreshCw } from 'lucide-react';
import { formatDate } from '@/lib/utils';
import type { MonitorStats } from '../hooks/useAutoAssign';

interface PriorityMonitorProps {
  data: MonitorStats | null;
  loading: boolean;
  onRefresh: () => void;
}

export function PriorityMonitor({ data, loading, onRefresh }: PriorityMonitorProps) {
  return (
    <section className="card space-y-3">
      <div className="flex justify-between items-center gap-2">
        <h2 className="font-semibold">Riwayat Penugasan</h2>
        <button type="button" onClick={onRefresh} disabled={loading} aria-label="Muat ulang riwayat"
          className="btn-ghost p-1.5">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {loading ? <p role="status">Memuat riwayat…</p> : data && (
        <>
          <p className="text-sm">{data.filledSlots} dari {data.totalSlotsMonth} posisi terisi bulan ini.</p>
          <div className="overflow-auto max-h-[60vh]">
            <table className="tbl text-sm w-full">
              <thead>
                <tr>
                  <th>Anggota</th>
                  <th>Lingkungan</th>
                  <th>Jadwal terakhir</th>
                  <th>Draf bulan ini</th><th>Terbit bulan ini</th>
                </tr>
              </thead>
              <tbody>
                {data.members.map(member => (
                  <tr key={member.id}>
                    <td>
                      <div className="font-medium">{member.nama_panggilan}</div>
                      {member.role==='Pengurus' && <div className="text-xs text-gray-500">Pengurus</div>}
                      {member.junior && <div className="text-xs text-gray-500">Misdinar baru</div>}
                    </td>
                    <td>{member.lingkungan || '—'}</td>
                    <td>{member.lastDate ? formatDate(member.lastDate, 'dd MMM yyyy') : 'Belum ada'}</td>
                    <td>{member.draftCount}</td><td>{member.countThisMonth}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
