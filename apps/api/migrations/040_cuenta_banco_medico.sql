-- 040: cuenta de banco del médico para el pago de sus aportes (el médico puede no tener cuenta en el portal).
-- Una cuenta por médico. Para médicos se aceptan más bancos que para dependientes (la regla de dependientes no cambia en la API).
ALTER TABLE cuentas_banco ALTER COLUMN usuario_id DROP NOT NULL;
ALTER TABLE cuentas_banco ADD COLUMN IF NOT EXISTS medico_id uuid UNIQUE REFERENCES medicos(id);
ALTER TABLE cuentas_banco DROP CONSTRAINT IF EXISTS cuentas_banco_dueno_check;
ALTER TABLE cuentas_banco ADD CONSTRAINT cuentas_banco_dueno_check CHECK ((usuario_id IS NOT NULL) <> (medico_id IS NOT NULL));
ALTER TABLE cuentas_banco DROP CONSTRAINT IF EXISTS cuentas_banco_banco_check;
ALTER TABLE cuentas_banco ADD CONSTRAINT cuentas_banco_banco_check CHECK (banco IN ('bhd','popular','banreservas','scotiabank','santacruz','promerica','bdi','caribe','banesco','vimenca','lopezdeharo','lafise','ademi','apap','cibao','lanacional','citibank'));
-- DOWN (solo si no hay cuentas de médicos):
-- DELETE FROM cuentas_banco WHERE medico_id IS NOT NULL; ALTER TABLE cuentas_banco DROP CONSTRAINT cuentas_banco_dueno_check;
-- ALTER TABLE cuentas_banco DROP COLUMN medico_id; ALTER TABLE cuentas_banco ALTER COLUMN usuario_id SET NOT NULL;
-- ALTER TABLE cuentas_banco DROP CONSTRAINT cuentas_banco_banco_check; ALTER TABLE cuentas_banco ADD CONSTRAINT cuentas_banco_banco_check CHECK (banco IN ('bhd','popular','banreservas'));
