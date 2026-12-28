-- Personal de FERSUAZ por invitación (27/12/2026): supervisores, finanzas, gerencia y administradores ya no se registran
-- en la página pública. Se guarda solo la huella (HMAC) del enlace, nunca el enlace. Solo agrega.
CREATE TABLE IF NOT EXISTS invitaciones (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  nombre      text NOT NULL,
  telefono    text,
  rol         text NOT NULL,
  hash        text NOT NULL DEFAULT '',
  expira      text NOT NULL,              -- ISO con hora
  estado      text NOT NULL DEFAULT 'pendiente', -- pendiente | aceptada | anulada
  creado_por  uuid REFERENCES users(id),
  usuario_id  uuid REFERENCES users(id),
  enviado_en  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz
);
CREATE INDEX IF NOT EXISTS invitaciones_email ON invitaciones (lower(email));

-- Para revertir: DROP TABLE invitaciones;
