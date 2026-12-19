-- 080: código al correo durante el registro, antes de que exista la cuenta.
-- Aditiva: tabla nueva. Se guarda solo la huella (HMAC) del código, nunca el código.
CREATE TABLE IF NOT EXISTS codigos_registro (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correo         text NOT NULL,
  hash           text NOT NULL,
  expira         text NOT NULL,   -- ISO con hora
  intentos       integer NOT NULL DEFAULT 0,
  usado_en       text,            -- reemplazado | fallo-envio | ISO al verificarse
  verificado_en  text,
  cuenta_id      uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz
);
CREATE INDEX IF NOT EXISTS codigos_registro_correo ON codigos_registro (correo, created_at DESC);
-- DOWN (solo con autorización):
-- DROP TABLE codigos_registro;
