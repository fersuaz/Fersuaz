-- 069: A la farmacia se le paga una comisión sobre lo que reportó (por defecto 10 %), no el monto del reporte.
-- Al aprobar se guarda el % y la comisión; al pagar, lo transferido. El % general está en configuracion
-- (clave comision_reportes_farmacia). Aditiva.
ALTER TABLE reportes_farmacia ADD COLUMN IF NOT EXISTS comision_pct numeric(6,2);
ALTER TABLE reportes_farmacia ADD COLUMN IF NOT EXISTS monto_comision numeric(14,2);
ALTER TABLE reportes_farmacia ADD COLUMN IF NOT EXISTS monto_pagado numeric(14,2);

-- Para revertir (manual, solo con autorización):
-- ALTER TABLE reportes_farmacia DROP COLUMN IF EXISTS monto_pagado, DROP COLUMN IF EXISTS monto_comision, DROP COLUMN IF EXISTS comision_pct;
