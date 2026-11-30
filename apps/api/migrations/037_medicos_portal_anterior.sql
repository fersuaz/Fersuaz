-- Médicos que llegan con el historial de aportes del portal anterior (kpi.fersuaz.net).
ALTER TABLE medicos DROP CONSTRAINT IF EXISTS medicos_fuente_check;
ALTER TABLE medicos ADD CONSTRAINT medicos_fuente_check CHECK (fuente IN ('manual','google','documento','ia','receta','registro','portal-anterior'));
-- Revertir (solo si no hay médicos importados):
-- ALTER TABLE medicos DROP CONSTRAINT medicos_fuente_check;
-- ALTER TABLE medicos ADD CONSTRAINT medicos_fuente_check CHECK (fuente IN ('manual','google','documento','ia','receta','registro'));
