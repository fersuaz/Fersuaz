-- 046: Desempeño Comercial. Territorios del reporte de ventas (T1 a T19) y el equipo que comparte cada uno.
-- Solo agrega tablas nuevas; no toca usuarios ni zonas. Los miembros del equipo nunca se borran:
-- se desactivan con fecha "hasta" para conservar el historial.
CREATE TABLE IF NOT EXISTS territorios (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo      text NOT NULL UNIQUE CHECK (codigo ~ '^T[0-9]{1,3}$'),
  nombre      text NOT NULL CHECK (char_length(nombre) BETWEEN 2 AND 120),
  lugares     jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{ provincia, municipios: [] }] ([] = toda la provincia)
  nota        text,
  estado      text NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),
  creado_por  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz
);

CREATE TABLE IF NOT EXISTS territorio_equipo (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territorio_id     uuid NOT NULL REFERENCES territorios(id),
  representante_id  uuid NOT NULL REFERENCES users(id),
  activo            boolean NOT NULL DEFAULT true,
  desde             date NOT NULL,
  hasta             date,
  motivo            text,
  agregado_por      uuid REFERENCES users(id),
  quitado_por       uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz,
  CHECK (hasta IS NULL OR hasta >= desde)
);
CREATE UNIQUE INDEX IF NOT EXISTS territorio_equipo_activo ON territorio_equipo (territorio_id, representante_id) WHERE activo;
CREATE INDEX IF NOT EXISTS territorio_equipo_rep ON territorio_equipo (representante_id) WHERE activo;

-- DOWN (solo con autorización):
-- DROP TABLE territorio_equipo; DROP TABLE territorios;
