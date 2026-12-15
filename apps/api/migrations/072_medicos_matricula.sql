-- 072: matrícula (exequátur) del médico. Se llena poco a poco desde la ficha; sirve para cruzar
-- con Close-Up sin depender del nombre. Se guarda sin ceros a la izquierda ("0000000206-91" → "206-91").
-- Aditiva y reversible: ver bloque DOWN.
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS matricula text;
CREATE UNIQUE INDEX IF NOT EXISTS medicos_matricula ON medicos (matricula) WHERE matricula IS NOT NULL AND estado <> 'inactivo';

-- DOWN
-- DROP INDEX medicos_matricula;
-- ALTER TABLE medicos DROP COLUMN matricula;
