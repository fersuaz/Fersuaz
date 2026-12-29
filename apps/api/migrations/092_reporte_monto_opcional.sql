-- Reporte de farmacia: el monto es opcional al cargarlo (29/12/2026). Si no se escribe ni se lee del archivo,
-- quien revisa lo pone al aprobar. Aditiva: solo quita el NOT NULL; el CHECK (> 0) sigue para cuando hay monto.
ALTER TABLE reportes_farmacia ALTER COLUMN monto_declarado DROP NOT NULL;
