-- 067: Un pueblo del reporte de ventas por artículo que el sistema no reconoce se ubica en una provincia y un municipio
-- oficiales (además de su territorio). Aditiva.
ALTER TABLE pueblos_territorio ADD COLUMN IF NOT EXISTS provincia text;
ALTER TABLE pueblos_territorio ADD COLUMN IF NOT EXISTS municipio text;

-- Para revertir (manual, solo con autorización):
-- ALTER TABLE pueblos_territorio DROP COLUMN IF EXISTS municipio; ALTER TABLE pueblos_territorio DROP COLUMN IF EXISTS provincia;
