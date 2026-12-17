-- 079: Índices para que los reportes por período no lean las tablas completas (rendimiento).
-- Solo agrega índices; no cambia datos.
CREATE INDEX IF NOT EXISTS recetas_fecha ON recetas (fecha);
CREATE INDEX IF NOT EXISTS vouchers_fecha ON vouchers (fecha);
CREATE INDEX IF NOT EXISTS recetas_medico_fecha ON recetas (medico_id, fecha);
CREATE INDEX IF NOT EXISTS recetas_promotora_fecha ON recetas (promotora_id, fecha);

-- DOWN (manual): DROP INDEX IF EXISTS recetas_fecha, vouchers_fecha, recetas_medico_fecha, recetas_promotora_fecha;
