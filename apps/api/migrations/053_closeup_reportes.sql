-- 053: Close Up. Cada mes (se actualiza el día 18) la gestión registra, por médico, los medicamentos de FERSUAZ
-- que Close Up muestra en cada categoría (C1 a C7) con su porcentaje de prescripción, y se le envía un reporte.
-- Aditiva. Un reporte por médico y mes; no se borra (se corrige y se vuelve a enviar).
CREATE TABLE IF NOT EXISTS closeup_reportes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  medico_id    uuid NOT NULL REFERENCES medicos(id),
  mes          text NOT NULL CHECK (mes ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  items        jsonb NOT NULL DEFAULT '[]'::jsonb,
  nota         text,
  cargado_por  uuid REFERENCES users(id),
  enviado_at   text,
  enviado_por  uuid REFERENCES users(id),
  envios       integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz,
  UNIQUE (medico_id, mes)
);

-- DOWN (solo con autorización):
-- DROP TABLE closeup_reportes;
