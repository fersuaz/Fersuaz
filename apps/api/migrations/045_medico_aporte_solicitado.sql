-- 045: el médico elige al registrarse el tipo de aporte (anual, mensual o rango).
-- La gerencia lo confirma o lo cambia al aprobar la cuenta.
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS aporte_solicitado text;
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS aporte_confirmado text;

-- DOWN
-- ALTER TABLE medicos DROP COLUMN IF EXISTS aporte_confirmado;
-- ALTER TABLE medicos DROP COLUMN IF EXISTS aporte_solicitado;
