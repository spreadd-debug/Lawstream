-- 059 · Una ficha por persona desde el primer contacto
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query (todo junto).
--
-- Problema que resuelve:
--   La consulta, el presupuesto, el recibo y el asunto encontraban al
--   cliente solo por el nombre tipeado. "El cliente aceptó" cambiaba solo
--   la consulta (el presupuesto quedaba "Enviado"), al abrir el asunto la
--   consulta quedaba "Aceptada" para siempre y una persona que volvía
--   aparecía como un lead nuevo.
--
-- Qué hace:
--   1. La tabla `clients` pasa a ser la ficha de la PERSONA. Nueva columna
--      `etapa`: 'Lead' (primer contacto) o 'Cliente' (aceptó un presupuesto
--      o tiene un asunto). NULL queda reservado para personas que nunca van
--      a ser clientes (jueces, peritos, contrapartes) cuando se sumen.
--   2. DNI único por estudio (cuando está cargado). La clave sigue siendo el
--      id interno, no el DNI.
--   3. Vínculos por id (nuevas columnas, todas opcionales):
--        consultations.client_id, consultations.matter_id
--        presupuestos.client_id
--        recibos.client_id
--        matters.client_id, matters.consultation_id
--      Cada vínculo exige que las dos filas sean del MISMO estudio
--      (FK compuesta id + firm_id), así no se puede apuntar a otro estudio.
--   4. Nuevo estado de consulta 'Convertida' (ya se abrió el asunto).
--   5. Funciones `aceptar_consulta` y `vincular_consulta_asunto` para que
--      aceptar y convertir cambien todo junto (consulta, presupuesto,
--      persona) en una sola transacción. Corren con los permisos del
--      usuario (SECURITY INVOKER): RLS y firm_isolation siguen aplicando.
--   6. Rellena los vínculos de los datos existentes de forma conservadora:
--      solo vincula cuando hay una única persona posible. Lo dudoso queda
--      sin vincular y aparece en el reporte del final.
--
-- Lo que NO toca:
--   • El contenido ni el número de ningún presupuesto o recibo. Los PDF
--     siguen usando `client_name` (copia del nombre al momento de emitir).
--   • Las políticas RLS existentes.
--
-- Registro: cada fila creada o cambiada queda en `migracion_059_log`, que
-- usa 059_personas_vinculos_rollback.sql para deshacer.
--
-- ⚠️ Idempotente: se puede correr varias veces (el relleno solo toca lo
--    que sigue sin vincular).
-- ⚠️ Requiere PostgreSQL 15+ (ON DELETE SET NULL de una sola columna).

BEGIN;

DO $$
BEGIN
  IF current_setting('server_version_num')::int < 150000 THEN
    RAISE EXCEPTION '059 requiere PostgreSQL 15 o superior (hay %)', current_setting('server_version');
  END IF;
END $$;

-- ══════════════════════════════════════════════════════════════
-- 0. Helpers de normalización (para comparar nombres y contactos)
-- ══════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.ls_norm_nombre(t TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(regexp_replace(
    translate(btrim(coalesce(t, '')), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'),
    '\s+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION public.ls_norm_digitos(t TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(coalesce(t, ''), '\D', '', 'g')
$$;

-- Últimos 8 dígitos del teléfono (ignora +54, 9, 011, etc.)
CREATE OR REPLACE FUNCTION public.ls_norm_tel(t TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN length(public.ls_norm_digitos(t)) >= 6
              THEN right(public.ls_norm_digitos(t), 8) ELSE '' END
$$;

CREATE OR REPLACE FUNCTION public.ls_norm_email(t TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(btrim(coalesce(t, '')))
$$;

-- ══════════════════════════════════════════════════════════════
-- 1. Log de la migración (solo lectura desde SQL editor; RLS sin
--    policies = ningún usuario de la app lo ve)
-- ══════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.migracion_059_log (
  id          BIGSERIAL PRIMARY KEY,
  tabla       TEXT        NOT NULL,
  fila_id     UUID        NOT NULL,
  accion      TEXT        NOT NULL,   -- 'creada' | 'vinculada' | 'estado' | 'ambigua'
  antes       JSONB,
  detalle     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.migracion_059_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.migracion_059_log FROM anon, authenticated;

-- ══════════════════════════════════════════════════════════════
-- 2. Persona: etapa + claves compuestas + DNI único por estudio
-- ══════════════════════════════════════════════════════════════

ALTER TABLE clients ADD COLUMN IF NOT EXISTS etapa TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_etapa_check') THEN
    ALTER TABLE clients ADD CONSTRAINT clients_etapa_check
      CHECK (etapa IS NULL OR etapa IN ('Lead', 'Cliente'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_id_firm_key') THEN
    ALTER TABLE clients ADD CONSTRAINT clients_id_firm_key UNIQUE (id, firm_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'consultations_id_firm_key') THEN
    ALTER TABLE consultations ADD CONSTRAINT consultations_id_firm_key UNIQUE (id, firm_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'matters_id_firm_key') THEN
    ALTER TABLE matters ADD CONSTRAINT matters_id_firm_key UNIQUE (id, firm_id);
  END IF;
END $$;

-- DNI único por estudio. Si ya hay DNIs repetidos, la migración se
-- detiene (no se aplica nada) y muestra cuáles son para resolverlos antes.
DO $$
DECLARE v_dups TEXT;
BEGIN
  SELECT string_agg(format('estudio %s · DNI %s (%s fichas)', firm_id, d, n), '; ')
    INTO v_dups
  FROM (
    SELECT firm_id, public.ls_norm_digitos(dni) AS d, count(*) AS n
    FROM clients
    WHERE public.ls_norm_digitos(dni) <> ''
    GROUP BY 1, 2 HAVING count(*) > 1
  ) x;
  IF v_dups IS NOT NULL THEN
    RAISE EXCEPTION 'Hay DNIs repetidos dentro de un estudio: %', v_dups;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS clients_firm_dni_uniq
  ON clients (firm_id, public.ls_norm_digitos(dni))
  WHERE public.ls_norm_digitos(dni) <> '';

-- ══════════════════════════════════════════════════════════════
-- 3. Columnas de vínculo + FKs del mismo estudio
-- ══════════════════════════════════════════════════════════════

ALTER TABLE consultations ADD COLUMN IF NOT EXISTS client_id       UUID;
ALTER TABLE consultations ADD COLUMN IF NOT EXISTS matter_id       UUID;
ALTER TABLE presupuestos  ADD COLUMN IF NOT EXISTS client_id       UUID;
ALTER TABLE recibos       ADD COLUMN IF NOT EXISTS client_id       UUID;
ALTER TABLE matters       ADD COLUMN IF NOT EXISTS client_id       UUID;
ALTER TABLE matters       ADD COLUMN IF NOT EXISTS consultation_id UUID;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('consultations', 'client_id',       'clients',       'consultations_client_firm_fkey'),
    ('consultations', 'matter_id',       'matters',       'consultations_matter_firm_fkey'),
    ('presupuestos',  'client_id',       'clients',       'presupuestos_client_firm_fkey'),
    ('recibos',       'client_id',       'clients',       'recibos_client_firm_fkey'),
    ('matters',       'client_id',       'clients',       'matters_client_firm_fkey'),
    ('matters',       'consultation_id', 'consultations', 'matters_consultation_firm_fkey')
  ) AS t(tbl, col, ref, cname)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.cname) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I, firm_id) '
        'REFERENCES %I (id, firm_id) ON DELETE SET NULL (%I)',
        r.tbl, r.cname, r.col, r.ref, r.col);
    END IF;
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (%I)',
                   'idx_' || r.tbl || '_' || r.col, r.tbl, r.col);
  END LOOP;
END $$;

-- Nuevo estado de consulta: 'Convertida' (ya tiene asunto abierto).
ALTER TABLE consultations DROP CONSTRAINT IF EXISTS consultations_status_check;
ALTER TABLE consultations ADD CONSTRAINT consultations_status_check
  CHECK (status IN ('Nueva', 'Contactada', 'Esperando info', 'Evaluando viabilidad',
                    'Presupuestada', 'Aceptada', 'Convertida', 'Rechazada', 'Archivada'));

-- ══════════════════════════════════════════════════════════════
-- 4. Funciones del flujo (una sola transacción cada una)
-- ══════════════════════════════════════════════════════════════

-- "El cliente aceptó": consulta Aceptada + su presupuesto Aceptado +
-- la persona pasa a Cliente.
CREATE OR REPLACE FUNCTION public.aceptar_consulta(p_consulta UUID, p_next_step TEXT DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_con  consultations%ROWTYPE;
  v_pres presupuestos%ROWTYPE;
BEGIN
  SELECT * INTO v_con FROM consultations WHERE id = p_consulta FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consulta no encontrada';
  END IF;
  IF v_con.status IN ('Rechazada', 'Archivada', 'Convertida') THEN
    RAISE EXCEPTION 'La consulta está %, no se puede aceptar', v_con.status;
  END IF;
  IF v_con.client_id IS NULL THEN
    RAISE EXCEPTION 'Vinculá la consulta a una persona antes de aceptar';
  END IF;

  SELECT * INTO v_pres FROM presupuestos
   WHERE consultation_id = p_consulta AND status <> 'Rechazado'
   ORDER BY created_at DESC LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Falta el presupuesto de honorarios';
  END IF;
  IF v_pres.status = 'Borrador' THEN
    RAISE EXCEPTION 'El presupuesto debe estar al menos enviado al cliente';
  END IF;

  UPDATE presupuestos
     SET status      = 'Aceptado',
         approved_at = coalesce(approved_at, now()),
         client_id   = coalesce(client_id, v_con.client_id),
         updated_at  = now()
   WHERE id = v_pres.id;

  UPDATE consultations
     SET status    = 'Aceptada',
         next_step = coalesce(p_next_step, next_step)
   WHERE id = p_consulta;

  UPDATE clients
     SET etapa = 'Cliente', last_activity = now()
   WHERE id = v_con.client_id;

  RETURN v_pres.id;
END $$;

-- Al abrir el asunto desde una consulta aceptada: vincula ida y vuelta,
-- cierra la consulta como 'Convertida' y pasa el presupuesto al asunto.
CREATE OR REPLACE FUNCTION public.vincular_consulta_asunto(p_consulta UUID, p_matter UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_con consultations%ROWTYPE;
  v_mat matters%ROWTYPE;
BEGIN
  SELECT * INTO v_con FROM consultations WHERE id = p_consulta FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Consulta no encontrada'; END IF;
  SELECT * INTO v_mat FROM matters WHERE id = p_matter FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Asunto no encontrado'; END IF;
  IF v_con.status NOT IN ('Aceptada', 'Convertida') THEN
    RAISE EXCEPTION 'La consulta tiene que estar aceptada para abrir el asunto (está %)', v_con.status;
  END IF;
  IF v_con.matter_id IS NOT NULL AND v_con.matter_id <> p_matter THEN
    RAISE EXCEPTION 'La consulta ya tiene otro asunto';
  END IF;
  IF v_con.client_id IS NOT NULL AND v_mat.client_id IS NOT NULL
     AND v_con.client_id <> v_mat.client_id THEN
    RAISE EXCEPTION 'La consulta y el asunto son de personas distintas';
  END IF;

  UPDATE matters
     SET consultation_id = p_consulta,
         client_id       = coalesce(client_id, v_con.client_id)
   WHERE id = p_matter;

  UPDATE consultations
     SET matter_id = p_matter,
         status    = 'Convertida',
         client_id = coalesce(client_id, v_mat.client_id),
         next_step = ''
   WHERE id = p_consulta;

  UPDATE presupuestos
     SET matter_id  = p_matter,
         client_id  = coalesce(client_id, v_con.client_id, v_mat.client_id),
         updated_at = now()
   WHERE consultation_id = p_consulta
     AND matter_id IS NULL
     AND status = 'Aceptado';

  UPDATE clients
     SET etapa = 'Cliente', last_activity = now()
   WHERE id = coalesce(v_con.client_id, v_mat.client_id);
END $$;

REVOKE ALL ON FUNCTION public.aceptar_consulta(UUID, TEXT)         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.vincular_consulta_asunto(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aceptar_consulta(UUID, TEXT)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.vincular_consulta_asunto(UUID, UUID) TO authenticated;

-- ══════════════════════════════════════════════════════════════
-- 5. Relleno conservador de los datos existentes
-- ══════════════════════════════════════════════════════════════
-- Regla: dos fichas son la misma persona solo si el nombre coincide
-- (sin tildes, mayúsculas ni espacios de más) y ningún contacto se
-- contradice (teléfono o email distintos cuando los dos están cargados).
-- Si hay más de una persona posible, se deja sin vincular y se reporta.

-- 5a. Consultas → personas existentes
CREATE TEMP TABLE _m059_cand ON COMMIT DROP AS
SELECT co.id AS con_id, cl.id AS per_id,
       (    (public.ls_norm_tel(co.phone)  <> '' AND public.ls_norm_tel(cl.phone)  <> ''
             AND public.ls_norm_tel(co.phone)  <> public.ls_norm_tel(cl.phone))
         OR (public.ls_norm_email(co.email) <> '' AND public.ls_norm_email(cl.email) <> ''
             AND public.ls_norm_email(co.email) <> public.ls_norm_email(cl.email))) AS conflicto,
       (    (public.ls_norm_tel(co.phone)  <> '' AND public.ls_norm_tel(co.phone)  = public.ls_norm_tel(cl.phone))
         OR (public.ls_norm_email(co.email) <> '' AND public.ls_norm_email(co.email) = public.ls_norm_email(cl.email))) AS coincide
FROM consultations co
JOIN clients cl
  ON cl.firm_id = co.firm_id
 AND public.ls_norm_nombre(cl.name) = public.ls_norm_nombre(co.name)
WHERE co.client_id IS NULL
  AND public.ls_norm_nombre(co.name) <> '';

CREATE TEMP TABLE _m059_pick ON COMMIT DROP AS
SELECT con_id,
       CASE WHEN count(*) FILTER (WHERE NOT conflicto) = 1
              THEN (array_agg(per_id) FILTER (WHERE NOT conflicto))[1]
            WHEN count(*) FILTER (WHERE NOT conflicto AND coincide) = 1
              THEN (array_agg(per_id) FILTER (WHERE NOT conflicto AND coincide))[1]
       END AS per_id,
       count(*) AS candidatos,
       count(*) FILTER (WHERE conflicto) AS con_conflicto
FROM _m059_cand
GROUP BY con_id;

INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'consultations', p.con_id, 'vinculada', jsonb_build_object('client_id', NULL),
       'persona existente ' || p.per_id
FROM _m059_pick p WHERE p.per_id IS NOT NULL;

UPDATE consultations co SET client_id = p.per_id
FROM _m059_pick p
WHERE p.per_id IS NOT NULL AND co.id = p.con_id AND co.client_id IS NULL;

INSERT INTO migracion_059_log (tabla, fila_id, accion, detalle)
SELECT 'consultations', p.con_id, 'ambigua',
       CASE WHEN p.con_conflicto = p.candidatos
            THEN 'hay una ficha con el mismo nombre pero otro teléfono o email'
            ELSE 'hay ' || p.candidatos || ' fichas con el mismo nombre' END
FROM _m059_pick p
WHERE p.per_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM migracion_059_log l
                  WHERE l.tabla = 'consultations' AND l.fila_id = p.con_id AND l.accion = 'ambigua');

-- 5b. Consultas sin ninguna ficha con su nombre → se crea la persona.
--     Si el mismo nombre aparece en varias consultas, se las une solo si
--     comparten teléfono o email y nada se contradice.
CREATE TEMP TABLE _m059_grupo ON COMMIT DROP AS
SELECT co.firm_id, public.ls_norm_nombre(co.name) AS nombre_n,
       array_agg(co.id ORDER BY co.created_at) AS con_ids,
       count(*) AS n,
       count(DISTINCT nullif(public.ls_norm_tel(co.phone), ''))    AS tels,
       count(DISTINCT nullif(public.ls_norm_email(co.email), ''))  AS emails,
       bool_and(public.ls_norm_tel(co.phone)  <> '') AS todos_con_tel,
       bool_and(public.ls_norm_email(co.email) <> '') AS todos_con_email
FROM consultations co
WHERE co.client_id IS NULL
  AND public.ls_norm_nombre(co.name) <> ''
  AND NOT EXISTS (SELECT 1 FROM _m059_cand c WHERE c.con_id = co.id)
GROUP BY 1, 2;

CREATE TEMP TABLE _m059_nuevas ON COMMIT DROP AS
SELECT g.*, gen_random_uuid() AS per_id
FROM _m059_grupo g
WHERE g.n = 1
   -- todas tienen el MISMO teléfono y ningún email distinto…
   OR (g.todos_con_tel   AND g.tels   = 1 AND g.emails <= 1)
   -- …o todas tienen el MISMO email y ningún teléfono distinto.
   OR (g.todos_con_email AND g.emails = 1 AND g.tels   <= 1);

INSERT INTO clients (id, firm_id, name, email, phone, type, last_activity, created_at)
SELECT n.per_id, n.firm_id,
       first_c.name,
       coalesce((SELECT co.email FROM consultations co WHERE co.id = ANY(n.con_ids)
                  AND public.ls_norm_email(co.email) <> '' ORDER BY co.created_at DESC LIMIT 1), ''),
       coalesce((SELECT co.phone FROM consultations co WHERE co.id = ANY(n.con_ids)
                  AND public.ls_norm_tel(co.phone) <> '' ORDER BY co.created_at DESC LIMIT 1), ''),
       'Persona',
       (SELECT max(co.created_at) FROM consultations co WHERE co.id = ANY(n.con_ids)),
       first_c.created_at
FROM _m059_nuevas n
JOIN LATERAL (SELECT co.name, co.created_at FROM consultations co
              WHERE co.id = n.con_ids[1]) first_c ON true;

INSERT INTO migracion_059_log (tabla, fila_id, accion, detalle)
SELECT 'clients', n.per_id, 'creada', 'desde ' || n.n || ' consulta(s)'
FROM _m059_nuevas n;

INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'consultations', c, 'vinculada', jsonb_build_object('client_id', NULL),
       'persona nueva ' || n.per_id
FROM _m059_nuevas n, unnest(n.con_ids) AS c;

UPDATE consultations co SET client_id = n.per_id
FROM _m059_nuevas n
WHERE co.id = ANY(n.con_ids) AND co.client_id IS NULL;

INSERT INTO migracion_059_log (tabla, fila_id, accion, detalle)
SELECT 'consultations', c, 'ambigua',
       'el mismo nombre está en ' || g.n || ' consultas y los contactos no alcanzan para saber si es la misma persona'
FROM _m059_grupo g, unnest(g.con_ids) AS c
WHERE NOT EXISTS (SELECT 1 FROM _m059_nuevas n WHERE n.firm_id = g.firm_id AND n.nombre_n = g.nombre_n)
  AND NOT EXISTS (SELECT 1 FROM migracion_059_log l
                  WHERE l.tabla = 'consultations' AND l.fila_id = c AND l.accion = 'ambigua');

-- 5c. Presupuestos: heredan la persona de su consulta; si no tienen
--     consulta, por nombre con una única ficha posible.
INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'presupuestos', p.id, 'vinculada', jsonb_build_object('client_id', NULL), 'desde su consulta'
FROM presupuestos p JOIN consultations co ON co.id = p.consultation_id
WHERE p.client_id IS NULL AND co.client_id IS NOT NULL AND co.firm_id = p.firm_id;

UPDATE presupuestos p SET client_id = co.client_id
FROM consultations co
WHERE co.id = p.consultation_id AND p.client_id IS NULL
  AND co.client_id IS NOT NULL AND co.firm_id = p.firm_id;

CREATE TEMP TABLE _m059_pres_nombre ON COMMIT DROP AS
SELECT p.id AS pres_id, count(cl.id) AS n, min(cl.id::text)::uuid AS per_id
FROM presupuestos p
LEFT JOIN clients cl ON cl.firm_id = p.firm_id
                    AND public.ls_norm_nombre(cl.name) = public.ls_norm_nombre(p.client_name)
WHERE p.client_id IS NULL
  AND p.consultation_id IS NULL
GROUP BY p.id;

INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'presupuestos', pres_id, 'vinculada', jsonb_build_object('client_id', NULL), 'por nombre (única ficha)'
FROM _m059_pres_nombre WHERE n = 1;

UPDATE presupuestos p SET client_id = x.per_id
FROM _m059_pres_nombre x WHERE x.n = 1 AND p.id = x.pres_id AND p.client_id IS NULL;

INSERT INTO migracion_059_log (tabla, fila_id, accion, detalle)
SELECT 'presupuestos', pres_id, 'ambigua',
       CASE WHEN n = 0 THEN 'ninguna ficha con ese nombre' ELSE n || ' fichas con ese nombre' END
FROM _m059_pres_nombre x
WHERE n <> 1
  AND NOT EXISTS (SELECT 1 FROM migracion_059_log l
                  WHERE l.tabla = 'presupuestos' AND l.fila_id = x.pres_id AND l.accion = 'ambigua');

INSERT INTO migracion_059_log (tabla, fila_id, accion, detalle)
SELECT 'presupuestos', p.id, 'ambigua', 'su consulta quedó sin persona'
FROM presupuestos p JOIN consultations co ON co.id = p.consultation_id
WHERE p.client_id IS NULL AND co.client_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM migracion_059_log l
                  WHERE l.tabla = 'presupuestos' AND l.fila_id = p.id AND l.accion = 'ambigua');

-- 5d. Recibos: heredan la persona de su presupuesto.
INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'recibos', r.id, 'vinculada', jsonb_build_object('client_id', NULL), 'desde su presupuesto'
FROM recibos r JOIN presupuestos p ON p.id = r.presupuesto_id
WHERE r.client_id IS NULL AND p.client_id IS NOT NULL AND p.firm_id = r.firm_id;

UPDATE recibos r SET client_id = p.client_id
FROM presupuestos p
WHERE p.id = r.presupuesto_id AND r.client_id IS NULL
  AND p.client_id IS NOT NULL AND p.firm_id = r.firm_id;

-- 5e. Asuntos → persona por nombre (los asuntos no guardan contacto,
--     así que solo con una única ficha posible).
CREATE TEMP TABLE _m059_mat ON COMMIT DROP AS
SELECT m.id AS mat_id, count(cl.id) AS n, min(cl.id::text)::uuid AS per_id
FROM matters m
LEFT JOIN clients cl ON cl.firm_id = m.firm_id
                    AND public.ls_norm_nombre(cl.name) = public.ls_norm_nombre(m.client)
WHERE m.client_id IS NULL
GROUP BY m.id;

INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'matters', mat_id, 'vinculada', jsonb_build_object('client_id', NULL), 'por nombre (única ficha)'
FROM _m059_mat WHERE n = 1;

UPDATE matters m SET client_id = x.per_id
FROM _m059_mat x WHERE x.n = 1 AND m.id = x.mat_id AND m.client_id IS NULL;

INSERT INTO migracion_059_log (tabla, fila_id, accion, detalle)
SELECT 'matters', mat_id, 'ambigua',
       CASE WHEN n = 0 THEN 'ninguna ficha con el nombre del cliente' ELSE n || ' fichas con el nombre del cliente' END
FROM _m059_mat x
WHERE n <> 1
  AND NOT EXISTS (SELECT 1 FROM migracion_059_log l
                  WHERE l.tabla = 'matters' AND l.fila_id = x.mat_id AND l.accion = 'ambigua');

-- 5f. Consulta aceptada ↔ asunto: se vinculan solo si la persona tiene
--     exactamente una consulta aceptada sin asunto y exactamente un
--     asunto principal sin consulta, abierto después de la consulta.
CREATE TEMP TABLE _m059_conv ON COMMIT DROP AS
SELECT co.id AS con_id, m.id AS mat_id, co.status AS status_antes
FROM consultations co
JOIN matters m
  ON m.client_id = co.client_id
 AND m.firm_id   = co.firm_id
 AND m.consultation_id IS NULL
 AND coalesce(m.kind, 'principal') = 'principal'
 AND m.created_at >= co.created_at - interval '1 day'
WHERE co.status = 'Aceptada' AND co.matter_id IS NULL AND co.client_id IS NOT NULL;

DELETE FROM _m059_conv x
WHERE (SELECT count(*) FROM _m059_conv y WHERE y.con_id = x.con_id) > 1
   OR (SELECT count(*) FROM _m059_conv y WHERE y.mat_id = x.mat_id) > 1;

INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'consultations', con_id, 'estado',
       jsonb_build_object('status', status_antes, 'matter_id', NULL), 'Convertida → asunto ' || mat_id
FROM _m059_conv;
INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'matters', mat_id, 'vinculada', jsonb_build_object('consultation_id', NULL), 'consulta ' || con_id
FROM _m059_conv;

UPDATE matters m SET consultation_id = x.con_id FROM _m059_conv x WHERE m.id = x.mat_id;
UPDATE consultations co SET matter_id = x.mat_id, status = 'Convertida', next_step = ''
FROM _m059_conv x WHERE co.id = x.con_id;

-- 5g. Aceptación: si la consulta está Aceptada/Convertida, su último
--     presupuesto "Enviado" pasa a "Aceptado". Solo cambia el estado
--     (no el contenido, el número ni la fecha de aprobación).
CREATE TEMP TABLE _m059_acept ON COMMIT DROP AS
SELECT DISTINCT ON (p.consultation_id) p.id AS pres_id, p.status AS status_antes
FROM presupuestos p
JOIN consultations co ON co.id = p.consultation_id
WHERE co.status IN ('Aceptada', 'Convertida')
  AND p.status <> 'Rechazado'
ORDER BY p.consultation_id, p.created_at DESC;

DELETE FROM _m059_acept WHERE status_antes <> 'Enviado';

INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'presupuestos', pres_id, 'estado', jsonb_build_object('status', status_antes), 'Aceptado (la consulta ya estaba aceptada)'
FROM _m059_acept;

UPDATE presupuestos p SET status = 'Aceptado' FROM _m059_acept x WHERE p.id = x.pres_id;

-- El presupuesto aceptado de una consulta convertida pasa al asunto.
INSERT INTO migracion_059_log (tabla, fila_id, accion, antes, detalle)
SELECT 'presupuestos', p.id, 'vinculada', jsonb_build_object('matter_id', NULL), 'asunto ' || co.matter_id
FROM presupuestos p JOIN consultations co ON co.id = p.consultation_id
WHERE co.matter_id IS NOT NULL AND p.matter_id IS NULL AND p.status = 'Aceptado';

UPDATE presupuestos p SET matter_id = co.matter_id
FROM consultations co
WHERE co.id = p.consultation_id AND co.matter_id IS NOT NULL
  AND p.matter_id IS NULL AND p.status = 'Aceptado';

-- 5h. Etapa de cada persona.
UPDATE clients cl SET etapa = CASE
    WHEN EXISTS (SELECT 1 FROM matters m WHERE m.client_id = cl.id)
      OR EXISTS (SELECT 1 FROM presupuestos p WHERE p.client_id = cl.id AND p.status = 'Aceptado')
      OR EXISTS (SELECT 1 FROM consultations co WHERE co.client_id = cl.id AND co.status IN ('Aceptada', 'Convertida'))
      THEN 'Cliente'
    WHEN EXISTS (SELECT 1 FROM consultations co WHERE co.client_id = cl.id)
      THEN 'Lead'
    ELSE 'Cliente'   -- fichas cargadas a mano como cliente, sin consulta
  END
WHERE cl.etapa IS NULL;

-- Las fichas nuevas que no digan otra cosa nacen como Cliente (camino
-- viejo de "Nuevo cliente"); la app nueva manda 'Lead' al crear consultas.
ALTER TABLE clients ALTER COLUMN etapa SET DEFAULT 'Cliente';

COMMIT;

-- ══════════════════════════════════════════════════════════════
-- 6. Reporte (solo lectura)
-- ══════════════════════════════════════════════════════════════

SELECT tabla, accion, count(*) AS filas
FROM migracion_059_log
GROUP BY 1, 2 ORDER BY 1, 2;

-- Lo que quedó sin vincular, para resolver a mano desde la app:
SELECT l.tabla, l.detalle,
       coalesce(co.name, p.client_name, m.client) AS nombre,
       coalesce(co.status, p.status, m.status)    AS estado,
       l.fila_id
FROM migracion_059_log l
LEFT JOIN consultations co ON l.tabla = 'consultations' AND co.id = l.fila_id
LEFT JOIN presupuestos  p  ON l.tabla = 'presupuestos'  AND p.id  = l.fila_id
LEFT JOIN matters       m  ON l.tabla = 'matters'       AND m.id  = l.fila_id
WHERE l.accion = 'ambigua'
ORDER BY l.tabla, nombre;
