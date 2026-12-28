-- Correos con la marca FERSUAZ (27/12/2026): frase secreta de "Correos seguros" (sale en cada correo para que la
-- persona sepa que es real) y cómo se confirmó un código de registro (botón del correo). Solo agrega.
ALTER TABLE codigos_registro ADD COLUMN IF NOT EXISTS via text;

CREATE TABLE IF NOT EXISTS correos_seguros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id),
  frase text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);

-- Para revertir: DROP TABLE correos_seguros; ALTER TABLE codigos_registro DROP COLUMN via;
