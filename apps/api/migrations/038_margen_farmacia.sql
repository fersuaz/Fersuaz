-- Margen de la farmacia sobre el costo de cada producto (en %). Vacío = el margen general (configuración 'margenFarmacia', 15 % por defecto).
ALTER TABLE medicamentos ADD COLUMN IF NOT EXISTS margen_farmacia numeric(6,2) CHECK (margen_farmacia IS NULL OR (margen_farmacia >= 0 AND margen_farmacia <= 300));
-- Revertir: ALTER TABLE medicamentos DROP COLUMN margen_farmacia;
