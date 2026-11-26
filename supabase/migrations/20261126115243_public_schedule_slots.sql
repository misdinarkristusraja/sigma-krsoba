CREATE OR REPLACE FUNCTION get_public_schedule()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result JSONB;
BEGIN
  SELECT COALESCE(
    jsonb_agg(ev_row ORDER BY (ev_row->>'tanggal_tugas')),
    '[]'::jsonb
  )
  INTO result
  FROM (
    SELECT jsonb_build_object(
      'id',              e.id,
      'perayaan',        e.perayaan,
      'nama_event',      e.nama_event,
      'tanggal_tugas',   e.tanggal_tugas,
      'tanggal_latihan', e.tanggal_latihan,
      'tanpa_latihan',   e.tanpa_latihan,
      'tipe_event',      e.tipe_event,
      'jumlah_misa',     e.jumlah_misa,
      'warna_liturgi',   e.warna_liturgi,
      'latihan_times',   e.latihan_times,
      'latihan_notes',   e.latihan_notes,
      'slot_schedule', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'slot', matches[1]::integer,
          'jam', matches[2],
          'tanggal', COALESCE(matches[4], e.tanggal_tugas::text)
        )), '[]'::jsonb)
        FROM regexp_matches(COALESCE(e.draft_note, ''), 'Slot[[:space:]]+([0-9]+):[[:space:]]*([0-9.]+)([|]([0-9]{4}-[0-9]{2}-[0-9]{2}))?', 'gi') AS matches
      ),
      'assignments', (
        SELECT COALESCE(jsonb_agg(
          jsonb_build_object(
            'slot_number', a.slot_number,
            'users', jsonb_build_object(
              'nama_panggilan', u.nama_panggilan,
              'lingkungan',     u.lingkungan
            )
          )
        ), '[]'::jsonb)
        FROM assignments a
        LEFT JOIN users u ON u.id = a.user_id
        WHERE a.event_id = e.id
      ),
      'event_pics', (
        SELECT COALESCE(jsonb_agg(
          jsonb_build_object(
            'slot',   ep.slot,
            'nama',   ep.nama,
            'urutan', ep.urutan
          ) ORDER BY ep.urutan
        ), '[]'::jsonb)
        FROM event_pics ep
        WHERE ep.event_id = e.id
      ),
      'event_pelatih', (
        SELECT COALESCE(jsonb_agg(
          jsonb_build_object(
            'nama',   epl.nama,
            'urutan', epl.urutan
          ) ORDER BY epl.urutan
        ), '[]'::jsonb)
        FROM event_pelatih epl
        WHERE epl.event_id = e.id
      )
    ) AS ev_row
    FROM events e
    WHERE e.tanggal_tugas >= CURRENT_DATE
      AND e.tipe_event::TEXT != 'Misa_Harian'
      AND e.is_draft = false
    ORDER BY e.tanggal_tugas
    LIMIT 12
  ) sub;

  RETURN COALESCE(result, '[]'::jsonb);
END;
$$;



