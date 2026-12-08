-- Endurecimiento de digital_products / product_upsells (revisión de seguridad).
-- Estado previo: la política «Anyone can read products» tenía USING (true) para el rol public
-- (cualquiera veía también productos inactivos/borradores) y anon/authenticated conservaban
-- permisos de escritura y TRUNCATE sobre la vista pública y sobre product_upsells.
-- RLS ya impedía escribir a no-admins; esto elimina la dependencia de una sola capa.

-- 1) Lectura pública: solo productos activos (el admin sigue viendo todo por su política ALL con has_role).
DROP POLICY IF EXISTS "Anyone can read products" ON public.digital_products;
CREATE POLICY "Anyone can read active products"
  ON public.digital_products
  FOR SELECT
  TO anon, authenticated
  USING (active = true);

-- 2) La vista pública es solo de lectura.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.digital_products_public FROM anon, authenticated;

-- 3) anon nunca escribe en las ofertas ni en el catálogo.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.product_upsells FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.digital_products FROM anon;

-- 4) authenticated conserva INSERT/UPDATE/DELETE (el admin escribe con su sesión, filtrado por RLS has_role),
--    pero sin TRUNCATE (que ignora RLS), REFERENCES ni TRIGGER.
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.digital_products FROM authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.product_upsells FROM authenticated;
