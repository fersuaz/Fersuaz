-- 074: Reuniones de cierre de mes (plan de marketing, objetivo 48) sobre los cronogramas de trabajo.
-- lugar: dónde se hace. categoria: 'cierre' para las reuniones de cierre (null en los demás).
-- lecturas: quién abrió el cronograma y cuándo ({ usuarioId: fecha ISO }), para saber quién lo vio y quién no.
-- Aditiva.
ALTER TABLE cronogramas_trabajo ADD COLUMN IF NOT EXISTS lugar text;
ALTER TABLE cronogramas_trabajo ADD COLUMN IF NOT EXISTS categoria text;
ALTER TABLE cronogramas_trabajo ADD COLUMN IF NOT EXISTS lecturas jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS cronogramas_trabajo_categoria ON cronogramas_trabajo (categoria, fecha);

-- DOWN (manual, solo con autorización)
-- DROP INDEX cronogramas_trabajo_categoria;
-- ALTER TABLE cronogramas_trabajo DROP COLUMN lecturas, DROP COLUMN categoria, DROP COLUMN lugar;
