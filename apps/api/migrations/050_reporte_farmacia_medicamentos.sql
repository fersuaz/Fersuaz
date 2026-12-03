-- 050: medicamentos que movió la farmacia en su reporte. La revisión los agrega (medicamento, cantidad, precio)
-- porque la farmacia sube un reporte total; al aprobarse suman a los rankings y al inventario.
ALTER TABLE reportes_farmacia ADD COLUMN IF NOT EXISTS items jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE reportes_farmacia ADD COLUMN IF NOT EXISTS items_total numeric(14,2);
ALTER TABLE reportes_farmacia ADD COLUMN IF NOT EXISTS items_por uuid REFERENCES users(id);

-- DOWN (solo con autorización):
-- ALTER TABLE reportes_farmacia DROP COLUMN items_por, DROP COLUMN items_total, DROP COLUMN items;
