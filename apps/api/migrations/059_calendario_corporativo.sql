-- 059: Calendario corporativo (diciembre 2026 a noviembre 2027). Cada fecha es un evento independiente (puede haber
-- dos el mismo día). Guarda la fecha histórica y la efectiva por separado, el contenido sugerido, la puntuación de
-- impacto, el flujo de aprobación (con aprobación médica cuando hay producto), comentarios e historial.
-- Aditiva. Un evento no se borra: se cancela.
CREATE TABLE IF NOT EXISTS calendario_eventos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo            text NOT NULL UNIQUE,
  titulo            text NOT NULL,
  categoria         text NOT NULL,
  fecha_original    text NOT NULL CHECK (fecha_original ~ '^\d{4}-\d{2}-\d{2}$'),
  fecha             text NOT NULL CHECK (fecha ~ '^\d{4}-\d{2}-\d{2}$'),
  fecha_efectiva    text CHECK (fecha_efectiva IS NULL OR fecha_efectiva ~ '^\d{4}-\d{2}-\d{2}$'),
  fecha_final       text CHECK (fecha_final IS NULL OR fecha_final ~ '^\d{4}-\d{2}-\d{2}$'),
  recurrencia       text,
  descripcion       text,
  contenido         jsonb NOT NULL DEFAULT '{}'::jsonb,
  puntos            jsonb NOT NULL DEFAULT '{}'::jsonb,
  total             integer NOT NULL DEFAULT 0 CHECK (total BETWEEN 0 AND 100),
  campana           text,
  area              text,
  producto          text,
  familia           boolean NOT NULL DEFAULT false,
  feriado           boolean NOT NULL DEFAULT false,
  interno           boolean NOT NULL DEFAULT false,
  estado            text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'planificacion', 'diseno', 'revision', 'aprobacion_medica', 'aprobado', 'programado', 'publicado', 'cancelado')),
  responsable_id    uuid REFERENCES users(id),
  plazo             text,
  publicacion       text,
  fuente            text,
  verificacion      text,
  verificado        boolean NOT NULL DEFAULT false,
  aprobado_medico_por uuid REFERENCES users(id),
  historia          text,
  alertas           jsonb NOT NULL DEFAULT '[30, 15, 7, 3, 1, 0]'::jsonb,
  comentarios       jsonb NOT NULL DEFAULT '[]'::jsonb,
  historial         jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz
);
CREATE INDEX IF NOT EXISTS calendario_eventos_fecha ON calendario_eventos (fecha);

-- DOWN (solo con autorización):
-- DROP TABLE calendario_eventos;
