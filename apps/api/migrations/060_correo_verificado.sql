-- 060: Verificación del correo con un código de 6 dígitos.
-- users.correo_verificado_en: cuándo la persona confirmó que el correo es suyo (NULL = sin verificar).
-- Si el correo cambia, vuelve a NULL y se pide de nuevo.
-- codigos_correo: códigos enviados. Se guarda solo la huella (HMAC) del código, nunca el código.
-- Vence a los 15 minutos y admite 5 intentos. Aditiva: no cambia ni borra nada existente.
ALTER TABLE users ADD COLUMN IF NOT EXISTS correo_verificado_en timestamptz;

CREATE TABLE IF NOT EXISTS codigos_correo (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  correo      text NOT NULL,
  hash        text NOT NULL,
  expira      text NOT NULL,   -- ISO con hora (el lector genérico recorta las fechas de tipo date)
  intentos    integer NOT NULL DEFAULT 0,
  usado_en    text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz
);
CREATE INDEX IF NOT EXISTS codigos_correo_user ON codigos_correo (user_id, created_at DESC);

-- DOWN (solo con autorización):
-- DROP TABLE codigos_correo;
-- ALTER TABLE users DROP COLUMN correo_verificado_en;
