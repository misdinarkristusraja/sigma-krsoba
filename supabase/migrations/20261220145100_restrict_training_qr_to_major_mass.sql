CREATE OR REPLACE FUNCTION public.record_latihan_scan(
  p_event_id uuid, p_latihan_id uuid, p_user_id uuid, p_raw_qr text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_attendance_id uuid; v_scan_id uuid; v_is_misa_besar boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid()
      AND role::text IN ('Administrator', 'Pengurus', 'Pendamping', 'Pelatih')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  SELECT e.is_misa_besar INTO v_is_misa_besar
  FROM public.event_latihan l JOIN public.events e ON e.id = l.event_id
  WHERE l.id = p_latihan_id AND e.id = p_event_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_SESSION');
  END IF;
  IF p_raw_qr IS NOT NULL AND v_is_misa_besar IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('ok', false, 'error', 'TRAINING_MANUAL_ONLY');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND NOT COALESCE(is_suspended, false)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_MEMBER');
  END IF;
  INSERT INTO public.event_latihan_attendance(latihan_id,user_id,hadir,marked_by)
    VALUES (p_latihan_id,p_user_id,true,auth.uid())
    ON CONFLICT (latihan_id,user_id) DO NOTHING RETURNING id INTO v_attendance_id;
  IF v_attendance_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ALREADY_RECORDED');
  END IF;
  INSERT INTO public.scan_records(user_id,event_id,scanner_user_id,scan_type,latihan_id,raw_qr_value)
    VALUES (p_user_id,p_event_id,auth.uid(),'latihan',p_latihan_id,p_raw_qr)
    RETURNING id INTO v_scan_id;
  UPDATE public.event_latihan_attendance SET scan_record_id=v_scan_id WHERE id=v_attendance_id;
  RETURN jsonb_build_object('ok', true, 'scan_id',v_scan_id);
END;
$$;
REVOKE ALL ON FUNCTION public.record_latihan_scan(uuid,uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_latihan_scan(uuid,uuid,uuid,text) TO authenticated;
