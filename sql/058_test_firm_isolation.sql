-- 058 · Prueba del aislamiento por firm (correr DESPUÉS de 058_firm_isolation_gaps.sql)
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query
--
-- Qué hace:
--   Se hace pasar por un Socio activo del estudio A (el más viejo) y, con
--   las mismas reglas que tiene la app, comprueba que:
--     • no ve ninguna fila de otro estudio en las 12 tablas corregidas,
--     • can_see_matter() da FALSE para un matter de otro estudio,
--     • no puede crear un recibo ni un hijo con el firm_id de otro estudio,
--     • no puede colgar un hijo de un matter de otro estudio.
--
-- En los dos intentos de escritura, el motivo del bloqueo debería decir
-- "row-level security". Si dice otra cosa (por ejemplo un CHECK de status),
-- el intento falló por otra razón y esa línea no prueba nada.
--
-- ⚠️ No deja NADA escrito: todo corre dentro de un bloque que termina
--    tirando un error a propósito. El resultado se lee en el mensaje de ese
--    error ("RESULTADO ..."). Si ves "RESULTADO", la prueba corrió.
--
-- Necesita: al menos 2 estudios, un Socio activo en el estudio A y al
-- menos un matter en otro estudio. Si falta algo, el mensaje lo dice.

DO $$
DECLARE
  v_firm_a      UUID;
  v_firm_b      UUID;
  v_socio_a     UUID;
  v_matter_b    UUID;
  v_presu_b     UUID;
  v_tbl         TEXT;
  v_n           BIGINT;
  v_report      TEXT := '';
  v_ok          BOOLEAN := TRUE;
  v_can         BOOLEAN;
  v_tablas      TEXT[] := ARRAY[
    'hijos_caso', 'reconvenciones', 'sociedades_interpuestas', 'bienes',
    'bien_valuaciones', 'causas_relacionadas', 'cautelares', 'veedores',
    'cuotas_alimentarias', 'cuota_conceptos_especie', 'controversias_caso',
    'recibos'
  ];
BEGIN
  -- Datos de prueba (como postgres, antes de cambiar de rol)
  SELECT p.firm_id, p.id INTO v_firm_a, v_socio_a
  FROM profiles p JOIN firms f ON f.id = p.firm_id
  WHERE p.role = 'Socio' AND p.is_active
  ORDER BY f.created_at, p.id
  LIMIT 1;

  IF v_socio_a IS NULL THEN
    RAISE EXCEPTION 'SIN DATOS: no hay ningún Socio activo para probar';
  END IF;

  SELECT id INTO v_firm_b FROM firms WHERE id <> v_firm_a ORDER BY created_at LIMIT 1;
  SELECT id INTO v_matter_b FROM matters WHERE firm_id <> v_firm_a LIMIT 1;
  SELECT id INTO v_presu_b FROM presupuestos WHERE firm_id <> v_firm_a LIMIT 1;

  IF v_firm_b IS NULL THEN
    RAISE EXCEPTION 'SIN DATOS: hace falta un segundo estudio';
  END IF;

  -- Pasar a ser el Socio del estudio A, con las reglas de la app
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_socio_a, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);

  IF public.current_firm_id() IS DISTINCT FROM v_firm_a THEN
    RAISE EXCEPTION 'No se pudo simular la sesión del Socio (current_firm_id = %)', public.current_firm_id();
  END IF;

  -- 1. Lectura: ninguna fila de otro estudio
  FOREACH v_tbl IN ARRAY v_tablas LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I WHERE firm_id <> $1', v_tbl)
      INTO v_n USING v_firm_a;
    v_report := v_report || format('%s=%s; ', v_tbl, v_n);
    IF v_n > 0 THEN v_ok := FALSE; END IF;
  END LOOP;

  -- 2. can_see_matter sobre un matter ajeno
  IF v_matter_b IS NOT NULL THEN
    v_can := public.can_see_matter(v_matter_b);
    v_report := v_report || format('can_see_matter(ajeno)=%s; ', v_can);
    IF v_can THEN v_ok := FALSE; END IF;
  ELSE
    v_report := v_report || 'can_see_matter(ajeno)=sin matter en otro estudio; ';
  END IF;

  -- 3. Escritura: recibo con firm_id ajeno
  BEGIN
    EXECUTE 'INSERT INTO public.recibos (presupuesto_id, client_name, monto_pesos, forma_pago, concepto, status, firm_id)
             VALUES ($1, $2, 1, $3, $4, $5, $6)'
      USING v_presu_b, 'PRUEBA 058', 'efectivo', 'prueba', 'emitido', v_firm_b;
    v_report := v_report || 'insert recibo ajeno=PERMITIDO; ';
    v_ok := FALSE;
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || format('insert recibo ajeno=bloqueado (%s); ', SQLERRM);
  END;

  -- 4. Escritura: hijo colgado de un matter ajeno (firm_id lo pone el trigger)
  IF v_matter_b IS NOT NULL THEN
    BEGIN
      EXECUTE 'INSERT INTO public.hijos_caso (matter_id, nombre, fecha_nacimiento) VALUES ($1, $2, $3)'
        USING v_matter_b, 'PRUEBA 058', DATE '2015-01-01';
      v_report := v_report || 'insert hijo en matter ajeno=PERMITIDO; ';
      v_ok := FALSE;
    EXCEPTION WHEN OTHERS THEN
      v_report := v_report || format('insert hijo en matter ajeno=bloqueado (%s); ', SQLERRM);
    END;
  END IF;

  -- Tirar error a propósito: deshace todo y muestra el resultado
  RAISE EXCEPTION 'RESULTADO % (nada quedó guardado): %',
    CASE WHEN v_ok THEN 'OK' ELSE 'FALLA' END, v_report;
END $$;
