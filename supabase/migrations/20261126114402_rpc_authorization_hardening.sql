-- The original implementations are private helpers; callers use checked wrappers.
ALTER FUNCTION public.admin_approve_registration(uuid, varchar, text)
  RENAME TO admin_approve_registration_unchecked;
REVOKE ALL ON FUNCTION public.admin_approve_registration_unchecked(uuid, varchar, text)
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_approve_registration(p_registration_id uuid, p_myid varchar, p_temp_password text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid()
      AND role::text IN ('Administrator', 'Pengurus', 'Pendamping')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  RETURN public.admin_approve_registration_unchecked(p_registration_id, p_myid, p_temp_password);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_approve_registration(uuid, varchar, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_registration(uuid, varchar, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_recalc_rekap()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid() AND role::text = 'Administrator'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  SELECT public.update_rekap_poin() INTO v_result;
  RETURN jsonb_build_object('ok', true, 'processed', v_result->>'processed');
END;
$$;
REVOKE ALL ON FUNCTION public.admin_recalc_rekap() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_recalc_rekap() TO authenticated;
REVOKE ALL ON FUNCTION public.update_rekap_poin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_rekap_poin() TO service_role;

ALTER FUNCTION public.process_misa_besar_scan(uuid, uuid, uuid, uuid, uuid)
  RENAME TO process_misa_besar_scan_unchecked;
REVOKE ALL ON FUNCTION public.process_misa_besar_scan_unchecked(uuid, uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.process_misa_besar_scan(
  p_scan_record_id uuid, p_event_id uuid, p_user_id uuid, p_scanner_id uuid, p_latihan_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR p_scanner_id IS DISTINCT FROM auth.uid() OR NOT EXISTS (
    SELECT 1 FROM public.users WHERE id = auth.uid()
      AND role::text IN ('Administrator', 'Pengurus', 'Pendamping', 'Pelatih')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.scan_records WHERE id = p_scan_record_id
      AND event_id = p_event_id AND user_id = p_user_id AND scanner_user_id = auth.uid()
  ) OR (p_latihan_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.event_latihan WHERE id = p_latihan_id AND event_id = p_event_id
  )) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'INVALID_SCAN');
  END IF;
  RETURN public.process_misa_besar_scan_unchecked(p_scan_record_id, p_event_id, p_user_id, auth.uid(), p_latihan_id);
END;
$$;
REVOKE ALL ON FUNCTION public.process_misa_besar_scan(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_misa_besar_scan(uuid, uuid, uuid, uuid, uuid) TO authenticated;
