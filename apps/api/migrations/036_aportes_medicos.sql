-- Aportes a médicos: tres modalidades independientes (anual, mensual y rango).
-- Reglas: las configuraciones tienen versión y no se editan (un cambio crea otra versión); cada mes cerrado
-- guarda la versión que usó y lo que se calculó, y no se recalcula; un solo pago por médico, modalidad y
-- período (índice único). Nada se borra: se suspende o se cierra.

CREATE TABLE IF NOT EXISTS aporte_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo text NOT NULL CHECK (tipo IN ('anual', 'mensual', 'rango')),
  version integer NOT NULL,
  config jsonb NOT NULL,
  nota text,
  creado_por uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS aporte_configs_version ON aporte_configs (tipo, version);

CREATE TABLE IF NOT EXISTS aporte_participaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  medico_id uuid NOT NULL REFERENCES medicos(id),
  tipo text NOT NULL CHECK (tipo IN ('anual', 'mensual', 'rango')),
  fecha_aceptacion date,
  fecha_inicio date,
  fecha_activacion date,
  monto_mensual numeric(12, 2),
  meta_meses integer,
  medicamentos jsonb NOT NULL DEFAULT '[]',
  estado_manual text CHECK (estado_manual IN ('suspendido', 'cerrado')),
  motivo text,
  creado_por uuid REFERENCES users(id),
  actualizado_por uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS aporte_participaciones_medico_tipo ON aporte_participaciones (medico_id, tipo);

CREATE TABLE IF NOT EXISTS aporte_periodos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participacion_id uuid NOT NULL REFERENCES aporte_participaciones(id),
  tipo text NOT NULL,
  mes text NOT NULL CHECK (mes ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  config_id uuid REFERENCES aporte_configs(id),
  entrada jsonb NOT NULL DEFAULT '{}',
  resultado jsonb NOT NULL DEFAULT '{}',
  generado numeric(12, 2) NOT NULL DEFAULT 0,
  pagable numeric(12, 2) NOT NULL DEFAULT 0,
  diferido numeric(12, 2) NOT NULL DEFAULT 0,
  logrado boolean NOT NULL DEFAULT false,
  ciclo integer,
  fuente text NOT NULL DEFAULT 'cierre',
  cerrado_por uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS aporte_periodos_mes ON aporte_periodos (participacion_id, mes);

CREATE TABLE IF NOT EXISTS aporte_pagos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participacion_id uuid NOT NULL REFERENCES aporte_participaciones(id),
  tipo text NOT NULL,
  clave text NOT NULL,
  meses jsonb NOT NULL DEFAULT '[]',
  monto numeric(12, 2) NOT NULL CHECK (monto > 0),
  isr numeric(12, 2) NOT NULL DEFAULT 0,
  neto numeric(12, 2) NOT NULL,
  detalle jsonb NOT NULL DEFAULT '{}',
  pagado_por uuid REFERENCES users(id),
  referencia text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS aporte_pagos_unico ON aporte_pagos (participacion_id, clave);
