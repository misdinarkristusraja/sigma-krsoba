import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { supabase as supabaseTyped } from '@/lib/supabase';
import { DEFAULT_ROTATION, parseRotation, ROTATION_KEY } from '@/lib/dutyRotation';

const supabase = supabaseTyped as any;

export function RotationSettings({ canEdit }: { canEdit: boolean }) {
  const [form, setForm] = useState({ times: '', limit: '', gap: '' });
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
        setForm({ times: rules.juniorTimes.join(', '), limit: String(rules.limit), gap: String(rules.gapDays) });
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
        juniorTimes: [...new Set(form.times.split(',').map(time => time.trim()))],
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
        Misdinar baru mengikuti jam yang sama hingga ulang tahun pertama akun. Penugasan mengutamakan anggota yang paling lama sejak tugas terakhir.
      </p>
      {loadError && <p role="alert" className="text-sm text-red-600">Aturan gagal dimuat.</p>}
      <fieldset disabled={!ready || !canEdit || saving} className="grid gap-3 sm:grid-cols-3">
        <label className="label">
          Jam misdinar baru (WIB)
          <input className="input" value={form.times} placeholder={DEFAULT_ROTATION.juniorTimes.join(', ')}
            onChange={e => setForm({ ...form, times: e.target.value })} />
          <span className="text-xs font-normal">Pisahkan beberapa jam dengan koma.</span>
        </label>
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
