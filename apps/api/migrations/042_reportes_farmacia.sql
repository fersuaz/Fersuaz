-- 042: reportes de ventas de farmacia. La farmacia (una dependiente ligada a ella) sube las páginas de su reporte
-- de un período con el monto total de medicamentos FERSUAZ. La revisión lo aprueba (con el monto del reporte o uno
-- corregido, con motivo) o lo rechaza. FERSUAZ paga el monto aprobado a la farmacia, no a la dependiente: no suma a
-- su comisión. Un reporte aprobado no se borra; el pago queda registrado en la misma fila.
CREATE TABLE IF NOT EXISTS reportes_farmacia (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  farmacia_id uuid NOT NULL REFERENCES farmacias(id),
  cargado_por uuid NOT NULL REFERENCES users(id),
  desde date NOT NULL,
  hasta date NOT NULL,
  paginas jsonb NOT NULL DEFAULT '[]'::jsonb,
  monto_declarado numeric(14,2) NOT NULL CHECK (monto_declarado > 0),
  monto_aprobado numeric(14,2) CHECK (monto_aprobado IS NULL OR monto_aprobado > 0),
  nota text,
  estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobado','rechazado')),
  motivo text,
  decidido_por uuid REFERENCES users(id),
  decidido_at timestamptz,
  pagado_at timestamptz,
  pagado_por uuid REFERENCES users(id),
  pago_referencia text,
  pago_cuenta jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  CHECK (hasta >= desde),
  CHECK (estado <> 'aprobado' OR monto_aprobado IS NOT NULL),
  CHECK (pagado_at IS NULL OR estado = 'aprobado')
);
CREATE INDEX IF NOT EXISTS reportes_farmacia_farmacia ON reportes_farmacia (farmacia_id, desde);
CREATE INDEX IF NOT EXISTS reportes_farmacia_estado ON reportes_farmacia (estado);

-- Cuenta de banco de la farmacia, para pagarle sus reportes. Cada cuenta es de un solo dueño: dependiente, médico o farmacia.
ALTER TABLE cuentas_banco ADD COLUMN IF NOT EXISTS farmacia_id uuid UNIQUE REFERENCES farmacias(id);
ALTER TABLE cuentas_banco DROP CONSTRAINT IF EXISTS cuentas_banco_dueno_check;
ALTER TABLE cuentas_banco ADD CONSTRAINT cuentas_banco_dueno_check CHECK (((usuario_id IS NOT NULL)::int + (medico_id IS NOT NULL)::int + (farmacia_id IS NOT NULL)::int) = 1);

-- DOWN (solo si no hay reportes ni cuentas de farmacias):
-- DROP TABLE reportes_farmacia;
-- DELETE FROM cuentas_banco WHERE farmacia_id IS NOT NULL; ALTER TABLE cuentas_banco DROP CONSTRAINT cuentas_banco_dueno_check;
-- ALTER TABLE cuentas_banco DROP COLUMN farmacia_id;
-- ALTER TABLE cuentas_banco ADD CONSTRAINT cuentas_banco_dueno_check CHECK ((usuario_id IS NOT NULL) <> (medico_id IS NOT NULL));
