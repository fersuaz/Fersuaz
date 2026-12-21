-- Seguridad de acceso (20/12/2026): verificación en 2 pasos por correo (opcional, cada persona la activa) y
-- entrada con Face ID o huella (llaves de acceso / WebAuthn). Solo agrega: no cambia ni borra datos.
ALTER TABLE users ADD COLUMN IF NOT EXISTS dos_factores boolean NOT NULL DEFAULT false;

-- Llaves de acceso: la clave PÚBLICA del dispositivo (la privada nunca sale del teléfono). Sin datos biométricos.
CREATE TABLE IF NOT EXISTS llaves_acceso (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  credencial text NOT NULL UNIQUE,
  clave_publica jsonb NOT NULL,
  alg integer NOT NULL,
  contador bigint NOT NULL DEFAULT 0,
  nombre text,
  transportes jsonb,
  ultimo_uso text,            -- ISO con hora (el lector genérico recorta las fechas)
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS llaves_acceso_user ON llaves_acceso (user_id);

-- Desafíos de un solo uso para Face ID y para el código de entrada (vencen en minutos).
CREATE TABLE IF NOT EXISTS desafios_acceso (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hash text NOT NULL UNIQUE,
  tipo text NOT NULL,
  user_id uuid,
  expira text NOT NULL,       -- ISO con hora (como en codigos_correo)
  usado_en text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
-- DOWN (manual): DROP TABLE IF EXISTS desafios_acceso; DROP TABLE IF EXISTS llaves_acceso; ALTER TABLE users DROP COLUMN IF EXISTS dos_factores;
