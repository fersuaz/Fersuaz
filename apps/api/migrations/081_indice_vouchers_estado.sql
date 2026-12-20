-- Vouchers por estado: Revisión global (pendientes) y el reporte de pagos (aprobados) los filtran así.
-- Solo agrega un índice: no cambia ni borra datos.
CREATE INDEX IF NOT EXISTS vouchers_estado ON vouchers (estado);
-- DOWN (manual): DROP INDEX IF EXISTS vouchers_estado;
