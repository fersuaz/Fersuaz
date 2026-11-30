-- Al subir un voucher o una receta, el medicamento, el establecimiento y el médico son opcionales. La revisión
-- (administración, gerencia, supervisión) los completa o corrige y no se aprueba sin ellos: así cada venta y
-- cada receta cuentan por provincia, municipio, establecimiento, médico, promotora y dependiente.
ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS establecimiento_id uuid REFERENCES establecimientos(id);
ALTER TABLE recetas ALTER COLUMN medico_id DROP NOT NULL;
-- DOWN: ALTER TABLE vouchers DROP COLUMN establecimiento_id; (medico_id NOT NULL solo si ninguna receta lo tiene vacío)
