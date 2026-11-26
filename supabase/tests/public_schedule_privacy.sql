BEGIN;
INSERT INTO public.events (id, nama_event, tipe_event, tanggal_tugas, is_draft, draft_note)
VALUES ('00000000-0000-0000-0000-000000000081', 'Test Schedule', 'Misa_Khusus', CURRENT_DATE, false,
        'Catatan internal rahasia. Jam: Slot 1: 07.00|2026-12-25');
INSERT INTO public.event_pics (event_id, slot, nama, hp, urutan)
VALUES ('00000000-0000-0000-0000-000000000081', 1, 'Test PIC', '081234567890', 1);
DO $$
DECLARE event jsonb;
BEGIN
  SELECT value INTO event FROM jsonb_array_elements(public.get_public_schedule())
  WHERE value->>'id' = '00000000-0000-0000-0000-000000000081';
  IF event IS NULL OR event->'event_pics'->0->>'nama' IS DISTINCT FROM 'Test PIC' THEN
    RAISE EXCEPTION 'published schedule or PIC missing';
  END IF;
  IF event->'event_pics'->0 ? 'hp' THEN
    RAISE EXCEPTION 'public schedule exposes PIC phone number';
  END IF;
  IF event ? 'draft_note' THEN
    RAISE EXCEPTION 'public schedule exposes internal notes';
  END IF;
  IF event->'slot_schedule'->0->>'jam' IS DISTINCT FROM '07.00'
     OR event->'slot_schedule'->0->>'tanggal' IS DISTINCT FROM '2026-12-25' THEN
    RAISE EXCEPTION 'published slot schedule is missing';
  END IF;
END $$;
ROLLBACK;
