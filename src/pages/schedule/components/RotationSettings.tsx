import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { supabase as supabaseTyped } from '@/lib/supabase';
import { DEFAULT_ROTATION, parseRotation, ROTATION_KEY } from '@/lib/dutyRotation';

const supabase = supabaseTyped as any;

export function RotationSettings({ canEdit }: { canEdit: boolean }) {
  const [form, setForm] = useState({ all:false, times: '', limit: '', gap: '' });
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data, error } = await supabase.from('system_config').select('value').eq('key', ROTATION_KEY).maybeSingle();
        if (error) throw error;
        const rules = parseRotation(data?.value);
        if (cancelled) return;
        setForm({ all:!!rules.allJuniorTimes, times: rules.juniorTimes.join(', '), limit: String(rules.limit), gap: String(rules.gapDays) });
        setReady(true);
      } catch {
        if (!cancelled) setLoadError(true);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, []);

  async function save() {
    setSaving(true);
    try {
      const rules = parseRotation(JSON.stringify({
        allJuniorTimes: form.all,
        juniorTimes: form.all && !form.times.trim() ? DEFAULT_ROTATION.juniorTimes : [...new Set(form.times.split(',').map(time => time.trim().replace('.',':')))],
        limit: Number(form.limit),
        gapDays: form.gap === '' ? NaN : Number(form.gap),
      }));
      const { error } = await supabase.from('system_config')
        .upsert({ key: ROTATION_KEY, value: JSON.stringify(rules) }, { onConflict: 'key' });
      if (error) throw error;
      toast.success('Aturan rotasi disimpan.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Aturan rotasi gagal disimpan.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card space-y-3">
      <h2 className="font-semibold">Aturan Penugasan Otomatis</h2>
      <p className="text-sm text-gray-600 dark:text-slate-300">
        Batas jam hanya berlaku untuk misdinar dengan akun berusia kurang dari setahun pada tanggal tugas. Pengurus boleh semua jam. Cuti, jarak tugas dan batas 28 hari berlaku untuk keduanya. Draf juga memesan posisi.
      </p>
      {loadError && <p role="alert" className="text-sm text-red-600">Aturan gagal dimuat.</p>}
      <fieldset disabled={!ready || !canEdit || saving} className="grid gap-3 sm:grid-cols-3">
        <div>
          <p className="label">Jam misdinar baru (WIB)</p>
          <div className="flex gap-3 flex-wrap text-sm py-2">
            {[true,false].map(all=><label key={String(all)} className="flex items-center gap-2">
              <input type="radio" name="junior-mode" checked={form.all===all} onChange={()=>setForm({...form,all})}/>
              {all?'Semua jam':'Jam tertentu'}
            </label>)}
          </div>
          {!form.all && <label className="text-xs">Pisahkan jam dengan koma, misalnya 06:00, 08:00
            <input className="input mt-1" aria-label="Jam misdinar baru" value={form.times} onChange={e=>setForm({...form,times:e.target.value})}/>
          </label>}
        </div>
        <label className="label">
          Maksimum tugas per 28 hari
          <input className="input" type="number" min="1" max="28" step="1" value={form.limit}
            onChange={e => setForm({ ...form, limit: e.target.value })} />
        </label>
        <label className="label">
          Jarak minimum antar tugas (hari)
          <input className="input" type="number" min="0" max="28" step="1" value={form.gap}
            onChange={e => setForm({ ...form, gap: e.target.value })} />
        </label>
      </fieldset>
      {canEdit && <button type="button" className="btn-primary btn-sm" disabled={!ready || saving} onClick={save}>
        {saving ? 'Menyimpan…' : 'Simpan aturan'}
      </button>}
    </section>
  );
}
