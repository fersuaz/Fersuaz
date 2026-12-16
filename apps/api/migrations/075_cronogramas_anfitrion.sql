-- 075: Anfitrión y presentador del cronograma de trabajo (nombre y posición de cada uno), para el panel y el PDF.
-- { anfitrion: { nombre, posicion }, presentador: { nombre, posicion } }. Aditiva.
ALTER TABLE cronogramas_trabajo ADD COLUMN IF NOT EXISTS personas jsonb NOT NULL DEFAULT '{}'::jsonb;

-- DOWN (manual, solo con autorización)
-- ALTER TABLE cronogramas_trabajo DROP COLUMN personas;
