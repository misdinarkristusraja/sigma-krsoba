import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { periodStart } from '../lib/servicePeriod';

const example = {
  kode: '2027-01-minggu-1', nama: 'Misa Mingguan', jenis: 'Mingguan',
  misa: [{ tanggal: '2027-01-03', jam: '08:00', petugas: ['ID anggota'], pic: ['ID PIC'] }],
};
const attendance = { kode: example.kode, hadir: [{ tanggal: '2027-01-03', jam: '08:00', slot: 1, id: 'ID anggota' }] };

export default function PeriodImport() {
  const [action, setAction] = useState('draft');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  let data: any;
  try { data = JSON.parse(text); } catch { data = null; }
  const slots = Array.isArray(data?.misa) ? data.misa : [];
  const rows = action === 'attendance' ? data?.hadir : slots;
  const valid = typeof data?.kode === 'string' && Array.isArray(rows) && rows.length > 0;
  async function submit() {
    if (!valid || busy) return;
    if (!window.confirm('Jalankan tindakan untuk ' + data.kode + '?')) return;
    setBusy(true);
    try {
      const { data: response, error } = await (supabase as any).rpc('period_import', { p_action: action, p_data: data });
      setResult(error?.message || [response.status, response.jumlah, response.id].filter(v => v != null).join(' · '));
    } catch { setResult('Gagal memeriksa hasil. Coba lagi dengan kode dan berkas yang sama.'); }
    finally { setBusy(false); }
  }
  return <details className="border-t pt-4 space-y-3">
    <summary className="cursor-pointer font-semibold">Impor jadwal dan presensi · Periode mulai {periodStart()}</summary>
    <p className="text-sm">Periode baru mulai 1 Januari 2027 WIB. Pilih satu berkas JSON per acara. Gunakan ID akun terverifikasi. Urutan misa menentukan nomor slot. Lengkapi latihan sebelum publikasi.</p>
    <select aria-label="Tindakan impor" disabled={busy} className="input" value={action} onChange={e => { setAction(e.target.value); setResult(''); }}>
      <option value="draft">Buat draf jadwal</option>
      <option value="attendance">Catat hadir manual pada jadwal terbit</option>
      <option value="cancel">Batalkan draf asli dengan berkas yang sama</option>
    </select>
    <details><summary className="cursor-pointer text-sm">Contoh format JSON</summary>
      <pre className="text-xs overflow-auto">{JSON.stringify(action === 'attendance' ? attendance : example, null, 2)}</pre>
    </details>
    <input aria-label="Berkas JSON" type="file" accept=".json" disabled={busy} onChange={async e => {
      const f = e.target.files?.[0];
      setText(''); setResult('');
      if (f) {
        try { setText(await f.text()); } catch { setResult('Berkas gagal dibaca.'); }
      }
    }} />
    {text && !valid && <p role="alert">Periksa format dan tindakan impor.</p>}
    {valid && <div className="space-y-2 text-sm">
      <b>{data.kode} · {String(data.nama || 'Hadir manual')}</b>
      {rows.map((row: any, i: number) => <p key={i}>{String(row?.tanggal)} · {String(row?.jam)} WIB · {action === 'attendance'
        ? 'Slot ' + row?.slot + ' · ' + row?.id : (row?.petugas?.length || 0) + ' petugas · ' + (row?.pic?.length || 0) + ' PIC'}</p>)}
      <button type="button" className="btn-primary" disabled={busy} onClick={submit}>{busy ? 'Memproses…' : action === 'cancel' ? 'Batalkan draf' : 'Simpan impor'}</button>
    </div>}
    <p role="status">{result}</p>
  </details>;
}
