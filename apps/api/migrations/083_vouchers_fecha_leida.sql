-- Fecha que se lee de la foto del voucher (con IA, si está activa) para compararla con la que eligió quien lo cargó.
-- Solo agrega columnas: no cambia ni borra datos.
ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS fecha_leida date;
ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS fecha_leida_nota text;
-- DOWN (manual): ALTER TABLE vouchers DROP COLUMN IF EXISTS fecha_leida, DROP COLUMN IF EXISTS fecha_leida_nota;
