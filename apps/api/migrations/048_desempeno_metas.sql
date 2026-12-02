-- 048: Desempeño Comercial. Metas por período: la general (oficial) y la de cada territorio.
-- La meta del territorio es la misma para su vendedor, visitador y promotor. Los reajustes se suman a la meta base.
-- Cada cambio queda en la auditoría; cada reporte publicado guarda las metas que usó.
CREATE TABLE IF NOT EXISTS metas_generales (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periodo         text NOT NULL UNIQUE CHECK (periodo ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  meta            numeric(14,2) NOT NULL CHECK (meta > 0),
  motivo          text,
  actualizado_por uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz
);
CREATE TABLE IF NOT EXISTS metas_territorio (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periodo         text NOT NULL CHECK (periodo ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  territorio_id   uuid NOT NULL REFERENCES territorios(id),
  meta_base       numeric(14,2) NOT NULL CHECK (meta_base >= 0),
  reajuste        numeric(14,2) NOT NULL DEFAULT 0,
  motivo          text,
  actualizado_por uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz,
  UNIQUE (periodo, territorio_id)
);

-- DOWN (solo con autorización):
-- DROP TABLE metas_territorio; DROP TABLE metas_generales;
