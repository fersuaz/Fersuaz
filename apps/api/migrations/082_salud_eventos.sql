-- Salud del sistema: pantallas lentas (más de 3 s) y errores del servidor, para avisar a la administración.
-- Sin datos personales: solo método, ruta sin ids, código, milisegundos y día. Solo agrega una tabla.
CREATE TABLE IF NOT EXISTS salud_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dia date NOT NULL,
  tipo text NOT NULL,
  metodo text NOT NULL,
  ruta text NOT NULL,
  estado integer NOT NULL,
  ms integer NOT NULL,
  instancia text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS salud_eventos_dia ON salud_eventos (dia);
-- DOWN (manual): DROP TABLE IF EXISTS salud_eventos;
