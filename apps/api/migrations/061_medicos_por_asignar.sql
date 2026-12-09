-- 061: "Por asignar" en los aportes.
-- no_es_mismo: fichas que la gestión dijo que NO son la misma persona (ya no se sugieren).
-- por_asignar_quitado: la gestión lo quitó de "Por asignar" (por ejemplo, un registro de prueba), con motivo y fecha.
-- Aditiva: no cambia ni borra nada existente.
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS no_es_mismo jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS por_asignar_quitado jsonb;
-- DOWN (solo con autorización):
-- ALTER TABLE medicos DROP COLUMN por_asignar_quitado;
-- ALTER TABLE medicos DROP COLUMN no_es_mismo;
