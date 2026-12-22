-- 059 · Prueba de la ficha de persona (correr DESPUÉS de 059_personas_vinculos.sql)
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query
--
-- Qué hace, haciéndose pasar por un Socio activo del estudio más viejo y
-- con las mismas reglas que tiene la app:
--   1. Crea un lead (persona) con su consulta y un presupuesto enviado.
--   2. "El cliente aceptó" (aceptar_consulta): consulta Aceptada,
--      presupuesto Aceptado con el MISMO número, persona → Cliente.
--   3. Abre el asunto y lo vincula (vincular_consulta_asunto): consulta
--      Convertida, asunto con la consulta, presupuesto con el asunto.
--   4. Emite un recibo con la persona: guarda la persona y el nombre tal
--      cual se imprimió.
--   5. Intenta apuntar una consulta a una persona de OTRO estudio → debe
--      fallar.
--   6. Intenta cargar dos personas con el mismo DNI → debe fallar.
--   7. Intenta aceptar una consulta sin persona → debe fallar.
--   8. No ve ninguna persona de otro estudio.
--
-- ⚠️ No deja NADA escrito: todo corre dentro de un bloque que termina
--    tirando un error a propósito. El resultado se lee en el mensaje de ese
--    error ("RESULTADO ..."). Si ves "RESULTADO", la prueba corrió.

DO $$
DECLARE
  v_firm_a    UUID;
  v_socio_a   UUID;
  v_cli_b     UUID;
  v_per       UUID;
  v_per2      UUID;
  v_con       UUID;
  v_con2      UUID;
  v_pre       UUID;
  v_mat       UUID;
  v_rec       UUID;
  v_txt       TEXT;
  v_n         BIGINT;
  v_report    TEXT := '';
  v_ok        BOOLEAN := TRUE;
BEGIN
  SELECT p.firm_id, p.id INTO v_firm_a, v_socio_a
  FROM profiles p JOIN firms f ON f.id = p.firm_id
  WHERE p.role = 'Socio' AND p.is_active
  ORDER BY f.created_at, p.id
  LIMIT 1;
  IF v_socio_a IS NULL THEN
    RAISE EXCEPTION 'SIN DATOS: no hay ningún Socio activo para probar';
  END IF;
  SELECT id INTO v_cli_b FROM clients WHERE firm_id <> v_firm_a LIMIT 1;

  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_socio_a, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);

  -- 1. Lead + consulta + presupuesto enviado
  INSERT INTO clients (name, phone, type, etapa)
  VALUES ('Prueba 059 Persona', '11 0000-0590', 'Persona', 'Lead')
  RETURNING id INTO v_per;
  INSERT INTO consultations (name, phone, status, origin, client_id)
  VALUES ('Prueba 059 Persona', '11 0000-0590', 'Presupuestada', 'Llamada', v_per)
  RETURNING id INTO v_con;
  INSERT INTO presupuestos (consultation_id, client_id, client_name, status, numero, subtotal_pesos)
  VALUES (v_con, v_per, 'Prueba 059 Persona', 'Enviado', 'PRE-T59', 1000)
  RETURNING id INTO v_pre;

  -- 2. Aceptar
  PERFORM public.aceptar_consulta(v_con, 'Convertir en asunto');
  SELECT co.status || '/' || p.status || '/' || p.numero || '/' || cl.etapa INTO v_txt
  FROM consultations co, presupuestos p, clients cl
  WHERE co.id = v_con AND p.id = v_pre AND cl.id = v_per;
  v_report := v_report || ' · aceptar=' || v_txt;
  IF v_txt <> 'Aceptada/Aceptado/PRE-T59/Cliente' THEN v_ok := FALSE; END IF;

  -- 3. Abrir asunto y vincular
  INSERT INTO matters (title, client, client_id, type, responsible)
  VALUES ('Prueba 059', 'Prueba 059 Persona', v_per, 'Familia', 'Prueba')
  RETURNING id INTO v_mat;
  PERFORM public.vincular_consulta_asunto(v_con, v_mat);
  SELECT co.status || '/' || (co.matter_id = v_mat) || '/' || (m.consultation_id = v_con) || '/' || (p.matter_id = v_mat)
    INTO v_txt
  FROM consultations co, matters m, presupuestos p
  WHERE co.id = v_con AND m.id = v_mat AND p.id = v_pre;
  v_report := v_report || ' · convertir=' || v_txt;
  IF v_txt <> 'Convertida/true/true/true' THEN v_ok := FALSE; END IF;

  -- 4. Recibo
  INSERT INTO recibos (presupuesto_id, client_id, client_name, monto_pesos, forma_pago, concepto, status, numero)
  VALUES (v_pre, v_per, 'Prueba 059 Persona', 500, 'Efectivo', 'Anticipo', 'Emitido', 'REC-T59')
  RETURNING id INTO v_rec;
  SELECT count(*) INTO v_n FROM recibos WHERE client_id = v_per AND client_name = 'Prueba 059 Persona';
  v_report := v_report || ' · recibo=' || v_n;
  IF v_n <> 1 THEN v_ok := FALSE; END IF;

  -- 5. Persona de otro estudio
  IF v_cli_b IS NOT NULL THEN
    BEGIN
      UPDATE consultations SET client_id = v_cli_b WHERE id = v_con;
      v_report := v_report || ' · OTRO ESTUDIO ACEPTADO (MAL)'; v_ok := FALSE;
    EXCEPTION WHEN OTHERS THEN
      v_report := v_report || ' · otro estudio bloqueado (' || SQLSTATE || ')';
    END;
  ELSE
    v_report := v_report || ' · (sin otro estudio para probar el cruce)';
  END IF;

  -- 6. DNI repetido
  BEGIN
    INSERT INTO clients (name, type, dni, etapa) VALUES ('Prueba 059 A', 'Persona', '99.059.059', 'Lead');
    INSERT INTO clients (name, type, dni, etapa) VALUES ('Prueba 059 B', 'Persona', '99059059',   'Lead');
    v_report := v_report || ' · DNI REPETIDO ACEPTADO (MAL)'; v_ok := FALSE;
  EXCEPTION WHEN unique_violation THEN
    v_report := v_report || ' · DNI repetido bloqueado';
  END;

  -- 7. Aceptar sin persona
  INSERT INTO consultations (name, status, origin) VALUES ('Prueba 059 Sin Persona', 'Presupuestada', 'Otro')
  RETURNING id INTO v_con2;
  BEGIN
    PERFORM public.aceptar_consulta(v_con2, NULL);
    v_report := v_report || ' · ACEPTÓ SIN PERSONA (MAL)'; v_ok := FALSE;
  EXCEPTION WHEN OTHERS THEN
    v_report := v_report || ' · sin persona bloqueado';
  END;

  -- 8. No ve personas de otro estudio
  SELECT count(*) INTO v_n FROM clients WHERE firm_id <> v_firm_a;
  v_report := v_report || ' · personas de otros estudios visibles=' || v_n;
  IF v_n <> 0 THEN v_ok := FALSE; END IF;

  RAISE EXCEPTION 'RESULTADO %: %', CASE WHEN v_ok THEN 'OK' ELSE 'FALLA' END, v_report;
END $$;
