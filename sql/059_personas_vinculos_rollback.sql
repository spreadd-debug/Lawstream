-- 059 · ROLLBACK — deshace 059_personas_vinculos.sql
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query (todo junto).
--
-- Orden recomendado si hay que volver atrás:
--   1. Revertir el deploy de la app (Vercel → deployment anterior), porque
--      la app nueva usa las columnas y funciones que esto borra.
--   2. Correr este script.
--
-- Qué hace:
--   • Devuelve a su estado anterior los presupuestos y consultas que la
--     migración cambió (según migracion_059_log).
--   • Las consultas que la app nueva haya pasado a 'Convertida' después
--     vuelven a 'Aceptada' (el estado viejo no existe).
--   • Borra las personas que creó la migración, SOLO si nada nuevo las
--     usa (una consulta, asunto, presupuesto o recibo creado después).
--     Las que quedan se listan al final.
--   • Quita funciones, columnas de vínculo, restricciones, índice de DNI,
--     la columna etapa y el log.
--
-- No toca: el contenido ni el número de presupuestos y recibos.

BEGIN;

-- 1. Estados que cambió la migración
UPDATE presupuestos p SET status = l.antes->>'status'
FROM migracion_059_log l
WHERE l.tabla = 'presupuestos' AND l.accion = 'estado' AND p.id = l.fila_id
  AND p.status = 'Aceptado';

UPDATE consultations co SET status = l.antes->>'status'
FROM migracion_059_log l
WHERE l.tabla = 'consultations' AND l.accion = 'estado' AND co.id = l.fila_id
  AND co.status = 'Convertida';

-- 'Convertida' hecha por la app después del deploy
UPDATE consultations SET status = 'Aceptada' WHERE status = 'Convertida';

-- presupuesto.matter_id puesto por la migración
UPDATE presupuestos p SET matter_id = NULL
FROM migracion_059_log l
WHERE l.tabla = 'presupuestos' AND l.accion = 'vinculada'
  AND l.antes ? 'matter_id' AND p.id = l.fila_id;

-- 2. Personas creadas por la migración que nadie nuevo usa
CREATE TEMP TABLE _r059_borrables ON COMMIT DROP AS
SELECT l.fila_id AS per_id
FROM migracion_059_log l
WHERE l.tabla = 'clients' AND l.accion = 'creada'
  AND NOT EXISTS (SELECT 1 FROM consultations co WHERE co.client_id = l.fila_id
                  AND NOT EXISTS (SELECT 1 FROM migracion_059_log x
                                  WHERE x.tabla = 'consultations' AND x.fila_id = co.id))
  AND NOT EXISTS (SELECT 1 FROM matters m WHERE m.client_id = l.fila_id
                  AND NOT EXISTS (SELECT 1 FROM migracion_059_log x
                                  WHERE x.tabla = 'matters' AND x.fila_id = m.id))
  AND NOT EXISTS (SELECT 1 FROM presupuestos p WHERE p.client_id = l.fila_id
                  AND NOT EXISTS (SELECT 1 FROM migracion_059_log x
                                  WHERE x.tabla = 'presupuestos' AND x.fila_id = p.id))
  AND NOT EXISTS (SELECT 1 FROM recibos r WHERE r.client_id = l.fila_id
                  AND NOT EXISTS (SELECT 1 FROM migracion_059_log x
                                  WHERE x.tabla = 'recibos' AND x.fila_id = r.id));

SELECT 'personas creadas por 059 que quedan (las usa algo nuevo)' AS aviso, cl.id, cl.name
FROM migracion_059_log l JOIN clients cl ON cl.id = l.fila_id
WHERE l.tabla = 'clients' AND l.accion = 'creada'
  AND l.fila_id NOT IN (SELECT per_id FROM _r059_borrables);

-- 3. Funciones
DROP FUNCTION IF EXISTS public.aceptar_consulta(UUID, TEXT);
DROP FUNCTION IF EXISTS public.vincular_consulta_asunto(UUID, UUID);

-- 4. FKs y columnas de vínculo (borrar las columnas suelta los vínculos
--    antes de borrar las personas)
ALTER TABLE consultations DROP CONSTRAINT IF EXISTS consultations_client_firm_fkey;
ALTER TABLE consultations DROP CONSTRAINT IF EXISTS consultations_matter_firm_fkey;
ALTER TABLE presupuestos  DROP CONSTRAINT IF EXISTS presupuestos_client_firm_fkey;
ALTER TABLE recibos       DROP CONSTRAINT IF EXISTS recibos_client_firm_fkey;
ALTER TABLE matters       DROP CONSTRAINT IF EXISTS matters_client_firm_fkey;
ALTER TABLE matters       DROP CONSTRAINT IF EXISTS matters_consultation_firm_fkey;

ALTER TABLE consultations DROP COLUMN IF EXISTS client_id;
ALTER TABLE consultations DROP COLUMN IF EXISTS matter_id;
ALTER TABLE presupuestos  DROP COLUMN IF EXISTS client_id;
ALTER TABLE recibos       DROP COLUMN IF EXISTS client_id;
ALTER TABLE matters       DROP COLUMN IF EXISTS client_id;
ALTER TABLE matters       DROP COLUMN IF EXISTS consultation_id;

DELETE FROM clients WHERE id IN (SELECT per_id FROM _r059_borrables);

-- 5. Restricciones e índices
ALTER TABLE clients       DROP CONSTRAINT IF EXISTS clients_id_firm_key;
ALTER TABLE consultations DROP CONSTRAINT IF EXISTS consultations_id_firm_key;
ALTER TABLE matters       DROP CONSTRAINT IF EXISTS matters_id_firm_key;
DROP INDEX IF EXISTS public.clients_firm_dni_uniq;
ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_etapa_check;
ALTER TABLE clients DROP COLUMN IF EXISTS etapa;

ALTER TABLE consultations DROP CONSTRAINT IF EXISTS consultations_status_check;
ALTER TABLE consultations ADD CONSTRAINT consultations_status_check
  CHECK (status IN ('Nueva', 'Contactada', 'Esperando info', 'Evaluando viabilidad',
                    'Presupuestada', 'Aceptada', 'Rechazada', 'Archivada'));

-- 6. Helpers y log
DROP FUNCTION IF EXISTS public.ls_norm_nombre(TEXT);
DROP FUNCTION IF EXISTS public.ls_norm_digitos(TEXT);
DROP FUNCTION IF EXISTS public.ls_norm_tel(TEXT);
DROP FUNCTION IF EXISTS public.ls_norm_email(TEXT);
DROP TABLE IF EXISTS public.migracion_059_log;

COMMIT;
