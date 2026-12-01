-- 041: cédula o identificación del titular de la cuenta del médico (opcional; 11 dígitos de cédula o pasaporte).
ALTER TABLE cuentas_banco ADD COLUMN IF NOT EXISTS identificacion text CHECK (identificacion IS NULL OR identificacion ~ '^[A-Z0-9]{5,20}$');
-- DOWN: ALTER TABLE cuentas_banco DROP COLUMN identificacion;
