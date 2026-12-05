-- 056: Solicitud de cambio de modalidad de aporte hecha por el médico desde su perfil.
-- Solo guarda la solicitud: la gerencia decide y hace el cambio (cambiarModalidad), que la limpia. Aditiva.
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS aporte_cambio_tipo text CHECK (aporte_cambio_tipo IN ('anual', 'mensual', 'rango'));
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS aporte_cambio_motivo text;
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS aporte_cambio_at text;

-- DOWN (solo con autorización):
-- ALTER TABLE medicos DROP COLUMN aporte_cambio_tipo, DROP COLUMN aporte_cambio_motivo, DROP COLUMN aporte_cambio_at;
