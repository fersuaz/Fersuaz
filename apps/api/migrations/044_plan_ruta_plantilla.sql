-- 044: el plan de ruta es una plantilla que se repite cada mes. "mes" pasa a ser el mes desde el que rige
-- esa versión; los cambios crean una versión desde el mes en que se hacen y los meses anteriores quedan igual.
-- "ajustes" guarda las decisiones por fecha (p. ej. que un feriado sí se trabaja).
ALTER TABLE planes_ruta ADD COLUMN IF NOT EXISTS ajustes jsonb NOT NULL DEFAULT '{}'::jsonb;

-- DOWN
-- ALTER TABLE planes_ruta DROP COLUMN IF EXISTS ajustes;
