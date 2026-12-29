import {usePreviewUX} from '../components/PreviewUX';
import DutyRoster from './DutyRoster';
import React, { useState, useEffect, useCallback } from 'react';
import { supabase as supabaseTyped } from '../lib/supabase';
const supabase = supabaseTyped as any;
import { useAuth } from '../contexts/AuthContext';
import { formatWIB, downloadCSV } from '../lib/utils';
import { jakartaLocalToISO, nextDate } from '../lib/jakartaDate';
import toast from 'react-hot-toast';
import { Search, Download, RefreshCw, AlertTriangle, CheckCircle, Filter, Edit2, Trash2, X, Save } from 'lucide-react';

const SCAN_TYPE_LABELS: Record<string, { label: string; color: string }> = {
  tugas:          { label: 'Tugas',         color: 'badge-green' },
  latihan:        { label: 'Latihan',       color: 'badge-blue' },
  walkin_tugas:   { label: 'Mengganti Tugas', color: 'badge-yellow' },
  walkin_latihan: { label: 'Mengganti Lat.', color: 'badge-purple' },
};

export default function ScanRecordsPage() {
  const { profile, isPengurus } = useAuth();
  const simple=usePreviewUX();
  const [advanced,setAdvanced]=useState(false);
  const [scope,setScope]=useState('');
  const [records,  setRecords]  = useState<any[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [search,   setSearch]   = useState('');
  const [failed,setFailed]=useState(false);
  const [filter,   setFilter]   = useState({ scan_type: '', anomaly: '', date: '',method:'',slot:'',mass:'' });
  const [page,     setPage]     = useState(0);
  const PAGE_SIZE = 50;
  const [revision,setRevision] = useState(0);
  const request = React.useRef(0);

  const loadRecords = useCallback(async () => {
    const current = ++request.current;
    setLoading(true);
    setRecords([]); setFailed(false);setPage(0);
    try {
      const combined: any[] = [];
      for (let offset=0; ; offset+=500) {
      let q = supabase
        .from('scan_records')
        .select(`
          id, event_id, input_method, duty_slot, scan_type, is_walk_in, walkin_reason, timestamp,
          qr_version, is_anomaly, anomaly_reason, anomaly_review_status,
          user:user_id(nickname, nama_panggilan, lingkungan, wilayah),
          scanner:scanner_user_id(nickname, nama_panggilan),
          event:event_id(nama_event, perayaan, tipe_event)
        `)
        .order('timestamp', { ascending: false }).order('id')
        .range(offset,offset+499);
      if (filter.anomaly === 'pending') q=q.eq('is_anomaly',true).is('anomaly_review_status',null);
      if (['approved','rejected'].includes(filter.anomaly)) q=q.eq('anomaly_review_status',filter.anomaly);
      if(filter.method) q=q.eq('input_method',filter.method);
      if(filter.slot) q=q.eq('duty_slot',Number(filter.slot));
      if (filter.scan_type) q = q.eq('scan_type', filter.scan_type);
      if (filter.anomaly === 'yes') q = q.eq('is_anomaly', true);
      if (filter.anomaly === 'no')  q = q.eq('is_anomaly', false);
      if (filter.date) {
        q = q.gte('timestamp', jakartaLocalToISO(filter.date + 'T00:00'))
             .lt('timestamp', jakartaLocalToISO(nextDate(filter.date) + 'T00:00'));
      }

      const { data, error } = await q;
      if (current !== request.current) return;
      if (error) throw error;
      combined.push(...data);
      if (data.length<500) break;
      }
      setRecords(combined);
      setRevision(n=>n+1);
    } catch (err: any) {
      if(current!==request.current)return;
      setFailed(true);
      toast.error('Gagal memuat riwayat scan.');
    } finally {
      if (current===request.current) setLoading(false);
    }
  }, [filter, profile?.id, isPengurus]);

  useEffect(() => { loadRecords(); }, [loadRecords]);

  useEffect(()=>{setPage(0);},[scope]);
  const filtered = records.filter(r =>
    (!simple || !scope || r.event_id+'/'+r.duty_slot===scope) &&
    (!filter.mass || r.event?.tipe_event===filter.mass) && (!search || [
      r.user?.nickname, r.user?.nama_panggilan, r.user?.lingkungan,
      r.user?.wilayah, r.scanner?.nickname, r.event?.perayaan, r.event?.nama_event, r.input_method, r.event?.tipe_event, r.duty_slot && "misa "+r.duty_slot
    ].some(v => String(v ?? '').toLowerCase().includes(search.toLowerCase())))
  );

  const total = filtered.length;
  function handleExport() {
    const headers = [
      { key:'id',label:'ID' }, { key:'method',label:'Metode' }, { key:'slot',label:'Misa' }, { key:'decision',label:'Pemeriksaan' },
      { key: 'timestamp',   label: 'Waktu' },
      { key: 'user_nick',   label: 'Anggota' },
      { key: 'user_name',   label: 'Nama Panggilan' },
      { key: 'lingkungan',  label: 'Lingkungan' },
      { key: 'scan_type',   label: 'Tipe Scan' },
      { key: 'event',       label: 'Event' },
      { key: 'scanner',     label: 'Scanner' },
      { key: 'walk_in',     label: 'Mengganti' },
      { key: 'anomaly',     label: 'Anomali' },
      { key: 'qr_version',  label: 'QR Version' },
    ];
    const rows = filtered.map(r => ({
      id: r.id, method: r.input_method || 'Lama / kegiatan',
      slot: r.duty_slot || '',
      decision: r.anomaly_review_status || (r.is_anomaly ? 'pending' : 'normal'),
      timestamp:  formatWIB(r.timestamp),
      user_nick:  r.user?.nickname || '',
      user_name:  r.user?.nama_panggilan || '',
      lingkungan: r.user?.lingkungan || '',
      scan_type:  r.scan_type || '',
      event:      r.event?.perayaan || r.event?.nama_event || '',
      scanner:    r.scanner?.nama_panggilan || '',
      walk_in:    r.is_walk_in ? 'Ya' : 'Tidak',
      anomaly:    r.is_anomaly ? 'Ya' : 'Tidak',
      qr_version: r.qr_version || '',
    }));
    downloadCSV(rows, headers, `scan-records-${Date.now()}.csv`);
  }

  const anomalyCount = filtered.filter(r => r.is_anomaly && !r.anomaly_review_status).length;
  async function reviewAnomaly(record: any, decision: 'approved' | 'rejected') {
    const reason = window.prompt(decision === 'approved' ? 'Alasan menyetujui presensi:' : 'Alasan menolak presensi:');
    if (!reason?.trim()) return;
    const { data, error } = await supabase.rpc('review_scan_anomaly', {
      p_scan_id: record.id, p_decision: decision, p_reason: reason.trim(),
    });
    if (error || !data?.ok) {
      toast.error('Gagal menyimpan keputusan pemeriksaan.');
      return;
    }
    toast.success('Keputusan pemeriksaan disimpan.');
    loadRecords();
  }

  return (
    <div className="space-y-5">
      {simple && <DutyRoster revision={revision} onScope={setScope}/>}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="page-title">{simple?(scope?'Riwayat jam terpilih':'Riwayat presensi'):'Riwayat Scan'}</h1>
          <p className="page-subtitle">{failed?'Riwayat tidak tersedia':total.toLocaleString('id')+' catatan'}{anomalyCount > 0 && ` · ${anomalyCount} anomali menunggu pemeriksaan`}</p>
        </div>
        <div className="flex gap-2">
          <button onClick={loadRecords} className="btn-ghost p-2" title="Refresh"><RefreshCw size={16} /></button>
          <button disabled={loading || !total} onClick={handleExport} className="btn-outline gap-2"><Download size={16} /> Export CSV</button>
        </div>
      </div>

      {!simple && <DutyRoster revision={revision} />}
      {/* Anomali alert */}
      {anomalyCount > 0 && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 rounded-xl p-3 flex items-center gap-2">
          <AlertTriangle size={16} className="text-red-600 dark:text-red-400 flex-shrink-0" />
          <p className="text-sm text-red-700 dark:text-red-300">
            <strong>{anomalyCount} scan anomali</strong> menunggu keputusan. Periksa alasan dan statusnya.
          </p>
          <button onClick={() => { setFilter(f => ({...f, anomaly: 'pending'})); setPage(0); }}
            className="ml-auto text-xs text-red-600 dark:text-red-400 underline">Lihat saja</button>
        </div>
      )}

      <div className="flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" />
          <input className="input pl-9" placeholder="Cari nama, lingkungan, event..."
            value={search} onChange={e => {setSearch(e.target.value);setPage(0);}} />
        </div>
        {simple && <button className="btn-outline gap-2" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}><Filter size={15}/>Filter{Object.values(filter).some(Boolean)?' aktif':''}</button>}
        {(!simple || advanced) && <>
        <input type="date" aria-label="Tanggal" className="input w-auto"
          value={filter.date}
          onChange={e => { setFilter(f => ({...f, date: e.target.value})); setPage(0); }} />
        <select aria-label="Jenis presensi" className="input w-auto" value={filter.scan_type}
          onChange={e => { setFilter(f => ({...f, scan_type: e.target.value})); setPage(0); }}>
          <option value="">Semua Tipe</option>
          {Object.entries(SCAN_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <select aria-label="Status anomali" className="input w-auto" value={filter.anomaly}
          onChange={e => { setFilter(f => ({...f, anomaly: e.target.value})); setPage(0); }}>
          <option value="">Semua</option>
          <option value="pending">Perlu diperiksa</option><option value="yes">Semua anomali</option>
          <option value="no">Normal saja</option>
          <option value="approved">Disetujui</option><option value="rejected">Ditolak</option>
        </select>
        {Object.entries({method:['manual','qr','import'],slot:['1','2','3','4'],mass:['Mingguan','Misa_Khusus','Misa_Harian']}).map(([k,values])=>
          <select key={k} className="input w-auto" aria-label={k} value={filter[k as keyof typeof filter]}
            onChange={e=>{setFilter({...filter,[k]:e.target.value});setPage(0);}}>
            <option value="">{k==='method'?'Semua metode':k==='mass'?'Semua jenis misa':'Semua jam'}</option>
            {values.map(v=><option value={v} key={v}>{k==='slot'?'Misa '+v:v.replace('_',' ')}</option>)}
          </select>)}
        </>}
        {(search || Object.values(filter).some(Boolean)) && (
          <button onClick={() => { setFilter({ scan_type: '', anomaly: '', date: '',method:'',slot:'',mass:'' }); setSearch('');setPage(0); }}
            className="btn-ghost text-xs text-gray-400 dark:text-slate-400">Reset filter</button>
        )}
      </div>


      {/* Table */}
      <div className="card overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Anggota</th>
                <th>Tipe</th>
                <th>Event</th>
                <th>Scanner</th>
                <th>Metode</th>
                <th>Status</th><th>Tindakan</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="text-center py-10 text-gray-400 dark:text-slate-400">Memuat...</td></tr>
              ) : failed ? <tr><td colSpan={8} role="alert">Riwayat belum lengkap. Muat ulang untuk melihat dan mengekspor data.</td></tr> : filtered.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-10 text-gray-400 dark:text-slate-400">Tidak ada data</td></tr>
              ) : filtered.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE).map(r => {
                const sl = SCAN_TYPE_LABELS[r.scan_type] || { label: r.scan_type, color: 'badge-gray' };
                return (
                  <tr key={r.id} className={r.is_anomaly ? 'bg-red-50/80 dark:bg-red-950/40' : ''}>
                    <td className="text-xs text-gray-500 dark:text-slate-400 whitespace-nowrap">{formatWIB(r.timestamp, 'dd/MM HH:mm')}</td>
                    <td>
                      <div className="font-semibold text-gray-900 dark:text-slate-100 text-sm">{r.user?.nama_panggilan || '?'}</div>
                      <div className="text-xs text-gray-400 dark:text-slate-400">@{r.user?.nickname} · {r.user?.lingkungan}</div>
                    </td>
                    <td>
                      <span className={`badge ${sl.color}`}>{sl.label}</span>
                      {r.is_walk_in && <span className="badge-yellow ml-1 text-xs">Mengganti</span>}
                    </td>
                    <td className="text-xs text-gray-600 dark:text-slate-300 max-w-40 truncate">
                      {r.event?.perayaan || r.event?.nama_event || '—'} {r.duty_slot && '· Misa '+r.duty_slot}
                    </td>
                    <td className="text-xs text-gray-500 dark:text-slate-300">{r.scanner?.nama_panggilan || '—'}</td>
                    <td>
                      <span className={`badge text-xs ${r.qr_version === 'legacy' ? 'badge-yellow' : 'badge-gray'}`}>
                        {r.input_method || (r.qr_version === 'legacy' ? 'Lama' : '—')}
                      </span>
                    </td>
                    <td>
                      {r.is_anomaly
                        ? <div className="text-xs text-red-600">
                            <span className="flex items-center gap-1"><AlertTriangle size={12} /> {r.anomaly_review_status === 'approved' ? 'Disetujui' : r.anomaly_review_status === 'rejected' ? 'Ditolak' : 'Menunggu pemeriksaan'}</span>
                            {r.anomaly_reason && <p className="mt-1">{r.anomaly_reason}</p>}
                          </div>
                        : <span className="flex items-center gap-1 text-xs text-green-600"><CheckCircle size={12} /> OK</span>
                      }
                    </td>
                    {profile && (
                      <td>
                        <div className="flex items-center gap-1">
                          {r.is_anomaly && !r.anomaly_review_status && <>
                            <button onClick={() => reviewAnomaly(r, 'approved')} className="btn-ghost text-xs">Setujui</button>
                            <button onClick={() => reviewAnomaly(r, 'rejected')} className="btn-ghost text-xs">Tolak</button>
                          </>}
                          {r.duty_slot && (!r.is_anomaly || r.anomaly_review_status==='approved') && <button onClick={()=>reviewAnomaly(r,'rejected')} className="btn-ghost text-xs">Batalkan dengan alasan</button>}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100">
            <span className="text-xs text-gray-500">
              Menampilkan {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} dari {total}
            </span>
            <div className="flex gap-2">
              <button onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} className="btn-outline btn-sm">← Prev</button>
              <button onClick={() => setPage(p => p + 1)} disabled={(page + 1) * PAGE_SIZE >= total} className="btn-outline btn-sm">Next →</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
