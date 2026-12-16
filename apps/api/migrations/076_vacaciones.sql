-- 076: Vacaciones del equipo. Cada representante, médico o dependiente (y encargado de farmacia) activa o desactiva
-- sus vacaciones en su panel; la gerencia ve cuántos están activos y cuántos de vacaciones, por grupo.
-- desde: día en que sale. hasta: día en que regresa (ese día ya está activo). Nada se borra: al terminar queda
-- con estado 'terminada', quién y cuándo. Mientras un médico está de vacaciones, nadie carga recetas a su nombre
-- con fecha de esos días, salvo que el administrador lo desbloquee (recetas_permitidas). Aditiva.
CREATE TABLE IF NOT EXISTS vacaciones (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id     uuid NOT NULL REFERENCES users(id),
  desde          text NOT NULL,                       -- AAAA-MM-DD
  hasta          text NOT NULL,                       -- AAAA-MM-DD (día de regreso)
  nota           text,
  estado         text NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'terminada')),
  terminada_at   text,                                -- ISO
  terminada_por  uuid REFERENCES users(id),
  motivo_fin     text CHECK (motivo_fin IN ('regreso', 'manual')),
  recetas_permitidas boolean NOT NULL DEFAULT false,   -- el administrador desbloquea las recetas de un médico (si fue un error)
  permitidas_por uuid REFERENCES users(id),
  creado_por     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz
);
CREATE INDEX IF NOT EXISTS vacaciones_usuario ON vacaciones (usuario_id, estado);

-- DOWN (manual, solo con autorización)
-- DROP TABLE vacaciones;
