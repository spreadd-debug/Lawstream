-- 058 · Multi-tenant — cerrar los huecos de aislamiento por firm
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query
--
-- Contexto (revisión de la base en vivo, 2026-12-22):
--   La migración 035 agregó la policy RESTRICTIVE `firm_isolation` a las 37
--   tablas que existían en ese momento. Las tablas creadas DESPUÉS (041–055)
--   tienen columna firm_id + trigger, pero nunca recibieron `firm_isolation`.
--   Sus policies solo preguntan `can_see_matter(matter_id)`, y esa función
--   devuelve TRUE para cualquier Socio/Secretario sobre CUALQUIER matter, de
--   cualquier estudio. Resultado: un Socio del estudio A puede leer y escribir
--   hijos, bienes, cuotas, cautelares, etc. del estudio B.
--
--   Además, `recibos` (creada fuera del repo) no tiene firm_id y su policy es
--   FOR ALL USING (true): cualquier usuario logueado de cualquier estudio ve y
--   modifica todos los recibos.
--
-- Qué hace esta migración:
--   1. can_see_matter() pasa a exigir que el matter sea del firm del usuario.
--      Esto también impide crear filas hijas colgadas de un matter ajeno.
--   2. Agrega `firm_isolation` (RESTRICTIVE, FOR ALL, USING + WITH CHECK) a
--      las 11 tablas que no la tenían — mismo patrón que 035.
--   3. recibos: agrega firm_id (backfill desde presupuestos), trigger
--      trg_set_firm_id, reemplaza las policies abiertas por una permissive
--      para usuarios activos + `firm_isolation`, y si `numero` es UNIQUE
--      global lo pasa a UNIQUE (firm_id, numero) para que cada estudio pueda
--      tener su propio REC-001.
--   4. Diagnóstico: lista cualquier tabla con firm_id que siga sin
--      `firm_isolation` (debería devolver 0 filas).
--
-- NO cambia:
--   • Qué ve cada rol dentro de su propio estudio (Socio/Secretario ven todo
--     su estudio, Abogado ve solo sus asignados).
--   • El código de la app: los INSERT siguen llegando sin firm_id y el
--     trigger lo completa desde current_firm_id().
--   • Las funciones de superadmin (SECURITY DEFINER, no pasan por RLS).
--
-- Dependencias: 011, 032, 033, 036, 041, 043, 045, 046, 047, 048, 055.
--
-- ⚠️ Idempotente: se puede correr varias veces.
-- ⚠️ Todo corre en una transacción: si algo falla, no se aplica nada.

BEGIN;

-- ══════════════════════════════════════════════════════════════
-- 0. Diagnóstico inicial
-- ══════════════════════════════════════════════════════════════

SELECT
  (SELECT COUNT(*) FROM firms) AS total_firms,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'recibos' AND column_name = 'firm_id'
  ) AS recibos_ya_tiene_firm_id;

-- ══════════════════════════════════════════════════════════════
-- 1. can_see_matter(): exigir que el matter sea del propio firm
-- ══════════════════════════════════════════════════════════════
-- Antes: Socio/Secretario → TRUE para cualquier matter de la base.
-- Ahora: el matter tiene que existir y pertenecer a current_firm_id().
-- Todos los callers ya protegen el caso matter_id NULL con
-- `matter_id IS NULL OR can_see_matter(matter_id)`.

CREATE OR REPLACE FUNCTION public.can_see_matter(matter_uuid UUID)
RETURNS BOOLEAN AS $$
  SELECT
    EXISTS (
      SELECT 1 FROM public.matters m
      WHERE m.id = matter_uuid
        AND m.firm_id = public.current_firm_id()
    )
    AND (
      public.user_role() IN ('Socio', 'Secretario')
      OR EXISTS (
        SELECT 1 FROM public.matter_assignments
        WHERE matter_id = matter_uuid AND profile_id = auth.uid()
      )
    );
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

-- ══════════════════════════════════════════════════════════════
-- 2. firm_isolation en las 11 tablas que no la tenían
-- ══════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public._mt_apply_firm_isolation(tbl TEXT)
RETURNS VOID AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'firm_id'
  ) THEN
    RAISE EXCEPTION 'La tabla % no tiene firm_id: no se puede aislar por firm', tbl;
  END IF;

  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON public.%I', tbl);
  EXECUTE format(
    'CREATE POLICY "firm_isolation" ON public.%I AS RESTRICTIVE FOR ALL '
    'TO public '
    'USING (firm_id = public.current_firm_id()) '
    'WITH CHECK (firm_id = public.current_firm_id())',
    tbl
  );
END;
$$ LANGUAGE plpgsql;

-- 041
SELECT public._mt_apply_firm_isolation('hijos_caso');
-- 043
SELECT public._mt_apply_firm_isolation('reconvenciones');
-- 045
SELECT public._mt_apply_firm_isolation('sociedades_interpuestas');
SELECT public._mt_apply_firm_isolation('bienes');
SELECT public._mt_apply_firm_isolation('bien_valuaciones');
-- 046
SELECT public._mt_apply_firm_isolation('causas_relacionadas');
-- 047
SELECT public._mt_apply_firm_isolation('cautelares');
SELECT public._mt_apply_firm_isolation('veedores');
-- 048
SELECT public._mt_apply_firm_isolation('cuotas_alimentarias');
SELECT public._mt_apply_firm_isolation('cuota_conceptos_especie');
-- 055
SELECT public._mt_apply_firm_isolation('controversias_caso');

-- ══════════════════════════════════════════════════════════════
-- 3. recibos
-- ══════════════════════════════════════════════════════════════

-- 3a. Columna firm_id
ALTER TABLE public.recibos ADD COLUMN IF NOT EXISTS firm_id UUID REFERENCES firms(id);

-- 3b. Backfill desde el presupuesto del recibo (hoy la tabla está vacía).
UPDATE public.recibos r
SET firm_id = p.firm_id
FROM public.presupuestos p
WHERE r.presupuesto_id = p.id
  AND r.firm_id IS NULL;

-- 3c. Abortar si quedó algún recibo sin firm (sin presupuesto o presupuesto
--     borrado). Mejor frenar que adivinar el estudio de un recibo.
DO $$
DECLARE
  v_huerfanos INT;
BEGIN
  SELECT COUNT(*) INTO v_huerfanos FROM public.recibos WHERE firm_id IS NULL;
  IF v_huerfanos > 0 THEN
    RAISE EXCEPTION
      'Hay % recibos sin firm_id (sin presupuesto asociado). Asignarles firm_id a mano y volver a correr.',
      v_huerfanos;
  END IF;
END $$;

ALTER TABLE public.recibos ALTER COLUMN firm_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_recibos_firm_id ON public.recibos(firm_id);

-- 3d. Trigger: los INSERT de la app llegan sin firm_id → lo completa.
DROP TRIGGER IF EXISTS trg_set_firm_id ON public.recibos;
CREATE TRIGGER trg_set_firm_id
  BEFORE INSERT ON public.recibos
  FOR EACH ROW EXECUTE FUNCTION public.set_firm_id_from_profile();

-- 3e. Policies: borrar TODAS las existentes (la base en vivo tiene una
--     FOR ALL USING (true) que no está en el repo, nombre desconocido) y
--     dejar: permissive para usuarios activos + RESTRICTIVE por firm.
ALTER TABLE public.recibos ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'recibos'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.recibos', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "recibos_select" ON public.recibos FOR SELECT USING (
  public.user_is_active()
);
CREATE POLICY "recibos_insert" ON public.recibos FOR INSERT WITH CHECK (
  public.user_is_active()
);
CREATE POLICY "recibos_update" ON public.recibos FOR UPDATE USING (
  public.user_is_active()
) WITH CHECK (
  public.user_is_active()
);
CREATE POLICY "recibos_delete" ON public.recibos FOR DELETE USING (
  public.user_is_active()
);

SELECT public._mt_apply_firm_isolation('recibos');

-- 3f. Numeración por estudio. createRecibo() arma el número contando los
--     recibos visibles; con RLS cuenta solo los del propio estudio, así que
--     dos estudios pueden generar "REC-001". Si `numero` es UNIQUE global,
--     lo pasamos a UNIQUE (firm_id, numero).
DO $$
DECLARE
  v_attnum  SMALLINT;
  v_dropped BOOLEAN := FALSE;
  r         RECORD;
BEGIN
  SELECT attnum INTO v_attnum
  FROM pg_attribute
  WHERE attrelid = 'public.recibos'::regclass AND attname = 'numero' AND NOT attisdropped;

  IF v_attnum IS NULL THEN
    RETURN;
  END IF;

  -- Constraints UNIQUE solo sobre numero
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.recibos'::regclass
      AND contype = 'u'
      AND conkey = ARRAY[v_attnum]
  LOOP
    EXECUTE format('ALTER TABLE public.recibos DROP CONSTRAINT %I', r.conname);
    v_dropped := TRUE;
  END LOOP;

  -- Índices UNIQUE sueltos solo sobre numero
  FOR r IN
    SELECT i.indexrelid::regclass::text AS idx
    FROM pg_index i
    WHERE i.indrelid = 'public.recibos'::regclass
      AND i.indisunique
      AND NOT i.indisprimary
      AND i.indnatts = 1
      AND i.indkey[0] = v_attnum
      AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid)
  LOOP
    EXECUTE format('DROP INDEX %s', r.idx);
    v_dropped := TRUE;
  END LOOP;

  IF v_dropped THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS uq_recibos_firm_numero ON public.recibos(firm_id, numero)';
  END IF;
END $$;

-- ══════════════════════════════════════════════════════════════
-- 4. Limpieza
-- ══════════════════════════════════════════════════════════════

DROP FUNCTION public._mt_apply_firm_isolation(TEXT);

COMMIT;

-- ══════════════════════════════════════════════════════════════
-- 5. Diagnóstico final
-- ══════════════════════════════════════════════════════════════

-- 5a. Tablas con firm_id que siguen SIN firm_isolation. Esperado: 0 filas.
SELECT c.table_name AS tabla_sin_aislamiento
FROM information_schema.columns c
JOIN information_schema.tables t
  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
WHERE c.table_schema = 'public'
  AND c.column_name = 'firm_id'
  AND t.table_type = 'BASE TABLE'
  AND NOT EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = c.table_name
      AND p.policyname = 'firm_isolation'
      AND p.permissive = 'RESTRICTIVE'
  )
ORDER BY 1;

-- 5b. Tablas públicas SIN firm_id (revisar que sean globales a propósito:
--     firms, feriados, version_normativa, super_admins, etc.).
SELECT t.table_name AS tabla_sin_firm_id
FROM information_schema.tables t
WHERE t.table_schema = 'public'
  AND t.table_type = 'BASE TABLE'
  AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = t.table_name AND c.column_name = 'firm_id'
  )
ORDER BY 1;

-- 5c. Policies resultantes de recibos.
SELECT policyname, permissive, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'recibos'
ORDER BY policyname;
