-- 068: Cronogramas de trabajo del equipo (reuniones, capacitaciones, planes): semanales y mensuales; el anual sale de los mensuales.
-- Cada uno puede ser visible al equipo o solo para la administración, llevar un flyer y un PDF, y notificar a personas
-- del equipo (campana y correo) y a correos de fuera de la plataforma. No se borran: se archivan. Aditiva.
CREATE TABLE IF NOT EXISTS cronogramas_trabajo (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo          text NOT NULL,
  tipo            text NOT NULL CHECK (tipo IN ('semanal', 'mensual')),
  fecha           text,              -- semanal: el día (AAAA-MM-DD)
  mes             text NOT NULL,     -- AAAA-MM (del día, en los semanales)
  hora_inicio     text,              -- HH:MM
  actividades     jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ actividad, tarea, minutos }]
  visible         boolean NOT NULL DEFAULT false,
  flyer           jsonb,             -- { clave, tipo, nombre }
  pdf             jsonb,             -- { clave, tipo, nombre }
  destinatarios   jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ usuarioId, correo }]
  correos_extra   jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ nombre, email }]
  envios          jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ fecha, por, campana, correos, externos }]
  estado          text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'archivado')),
  creado_por      uuid REFERENCES users(id),
  actualizado_por uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz
);
CREATE INDEX IF NOT EXISTS cronogramas_trabajo_mes ON cronogramas_trabajo (mes);

-- Para revertir (manual, solo con autorización):
-- DROP TABLE IF EXISTS cronogramas_trabajo;
