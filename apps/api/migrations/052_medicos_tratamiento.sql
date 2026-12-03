-- 052: Saludo de los correos a los médicos: "Dr." o "Dra.". Si queda vacío, se deduce del primer nombre.
-- Aditiva. Lo cambian la administración, la gerencia o el propio médico en su perfil.
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS tratamiento text CHECK (tratamiento IN ('Dr.', 'Dra.'));

-- DOWN (solo con autorización):
-- ALTER TABLE medicos DROP COLUMN tratamiento;
