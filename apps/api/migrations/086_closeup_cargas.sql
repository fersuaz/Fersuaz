-- Carga del reporte de Close-Up (Médicos Prescriptores por Mercado): una fila por archivo cargado,
-- sus datos agrupados por matrícula (un documento) y qué medicamento de FERSUAZ es cada mercado.
-- Solo agrega tablas. Los datos de Close-Up tienen licencia: solo los ve la gestión.
CREATE TABLE IF NOT EXISTS closeup_cargas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mes text NOT NULL CHECK (mes ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  geografia text,
  periodo text,
  archivo text,
  estado text NOT NULL DEFAULT 'vista_previa',
  resumen jsonb NOT NULL DEFAULT '{}'::jsonb,
  cargado_por uuid REFERENCES users(id),
  aplicada_por uuid REFERENCES users(id),
  aplicada_at text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS closeup_cargas_mes_estado ON closeup_cargas (mes, estado);
CREATE TABLE IF NOT EXISTS closeup_datos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  carga_id uuid NOT NULL REFERENCES closeup_cargas(id),
  datos jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS closeup_datos_carga ON closeup_datos (carga_id);
CREATE TABLE IF NOT EXISTS closeup_mercados (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mercado text NOT NULL UNIQUE,
  medicamento_id uuid REFERENCES medicamentos(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
-- DOWN (manual): DROP TABLE IF EXISTS closeup_datos; DROP TABLE IF EXISTS closeup_cargas; DROP TABLE IF EXISTS closeup_mercados;
