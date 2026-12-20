-- Aporte anual: monto acordado con el médico para un ciclo completo (reemplaza el calculado al pagar).
-- { "ciclo-1": { "monto": 35000, "calculado": 32833.33, "motivo": "...", "por": "<uuid>", "en": "AAAA-MM-DDTHH:MM:SSZ" } }
-- Solo agrega una columna: no cambia ni borra datos.
ALTER TABLE aporte_participaciones ADD COLUMN IF NOT EXISTS acuerdos_ciclo jsonb;
-- DOWN (manual): ALTER TABLE aporte_participaciones DROP COLUMN IF EXISTS acuerdos_ciclo;
