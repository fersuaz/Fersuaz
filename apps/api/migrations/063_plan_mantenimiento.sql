-- 063: presupuesto de mantenimiento del vehículo (cambio de aceite) por representante y mes.
-- Se suma a los gastos del plan de ruta, en su propia línea. Un registro por representante y mes; los cambios quedan en la auditoría.
-- Aditiva: no cambia ni borra nada existente.
CREATE TABLE IF NOT EXISTS plan_mantenimiento (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  representante_id  uuid NOT NULL REFERENCES users(id),
  mes               text NOT NULL CHECK (mes ~ '^\d{4}-\d{2}$'),
  monto             numeric(12,2) NOT NULL CHECK (monto >= 0),
  nota              text,
  asignado_por      uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz,
  UNIQUE (representante_id, mes)
);
-- DOWN (solo con autorización):
-- DROP TABLE plan_mantenimiento;
