-- 043: plan de ruta mensual por representante. Cada día tiene dos tandas (mañana y tarde) con su provincia y
-- municipio; se importa del Excel de rutas ("EL SUR - OCTUBRE") o se arma a mano. Guarda los km por día y el
-- costo calculado (combustible, comida, hotel) para los reportes. Solo la administración lo crea y aprueba.
CREATE TABLE IF NOT EXISTS planes_ruta (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  representante_id uuid NOT NULL REFERENCES users(id),
  mes text NOT NULL CHECK (mes ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  zona text,
  horario jsonb NOT NULL DEFAULT '{}'::jsonb,
  dias jsonb NOT NULL DEFAULT '[]'::jsonb,
  costos jsonb,
  estado text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador','aprobado')),
  fuente text,
  creado_por uuid REFERENCES users(id),
  aprobado_por uuid REFERENCES users(id),
  aprobado_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  UNIQUE (representante_id, mes)
);
CREATE INDEX IF NOT EXISTS planes_ruta_mes ON planes_ruta (mes);

-- Foto de perfil (la sube cada usuario al registrarse o en Mi cuenta). Sale en la ficha de ruta.
CREATE TABLE IF NOT EXISTS fotos_perfil (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id uuid NOT NULL UNIQUE REFERENCES users(id),
  adjunto jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);

-- DOWN: DROP TABLE fotos_perfil; DROP TABLE planes_ruta;
