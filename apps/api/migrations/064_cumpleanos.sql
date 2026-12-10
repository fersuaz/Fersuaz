-- 064: Cumpleaños de los usuarios.
-- users.fecha_nacimiento: AAAA-MM-DD que la persona escribe en Mi cuenta (opcional). Texto, para no mover el día por zona horaria.
-- cumple_obsequios: lo que la gestión registra del obsequio de cada año (entregado o no disponible), con quién lo anotó.
-- Aditiva: no cambia ni borra nada existente.
ALTER TABLE users ADD COLUMN IF NOT EXISTS fecha_nacimiento text;

CREATE TABLE IF NOT EXISTS cumple_obsequios (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id       uuid NOT NULL REFERENCES users(id),
  anio             integer NOT NULL,
  estado           text NOT NULL,      -- entregado | no_disponible
  nota             text,
  registrado_por   uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz,
  UNIQUE (usuario_id, anio)
);

-- Para revertir (manual, solo con autorización):
-- DROP TABLE IF EXISTS cumple_obsequios;
-- ALTER TABLE users DROP COLUMN IF EXISTS fecha_nacimiento;
