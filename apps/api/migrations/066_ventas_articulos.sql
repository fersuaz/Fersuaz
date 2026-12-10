-- 066: Desempeño Comercial. Reporte mensual "Ventas por Artículo Por Pueblo" (unidades por artículo y pueblo).
-- Igual que reportes_ventas: cada carga es una versión; publicar otra deja la anterior "reemplazado" (no se borra).
-- pueblos_territorio y articulos_medicamento guardan lo que la gestión asigna a mano, para los próximos meses.
-- Aditiva: no cambia nada existente.
CREATE TABLE IF NOT EXISTS reportes_articulos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periodo         text NOT NULL CHECK (periodo ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  version         integer NOT NULL CHECK (version >= 1),
  estado          text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'publicado', 'reemplazado', 'descartado')),
  archivo_nombre  text NOT NULL,
  archivo_tipo    text NOT NULL,
  archivo_clave   text NOT NULL,
  archivo_hash    text NOT NULL,
  archivo_tam     integer NOT NULL,
  resumen         jsonb NOT NULL DEFAULT '{}'::jsonb,
  cargado_por     uuid NOT NULL REFERENCES users(id),
  publicado_por   uuid REFERENCES users(id),
  publicado_at    timestamptz,
  descartado_por  uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz,
  UNIQUE (periodo, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS reportes_articulos_un_publicado ON reportes_articulos (periodo) WHERE estado = 'publicado';

CREATE TABLE IF NOT EXISTS reportes_articulos_lineas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporte_id  uuid NOT NULL REFERENCES reportes_articulos(id),
  articulo    text NOT NULL,
  pueblo      text NOT NULL,
  unidades    numeric(14,3) NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz
);
CREATE INDEX IF NOT EXISTS reportes_articulos_lineas_rep ON reportes_articulos_lineas (reporte_id);

CREATE TABLE IF NOT EXISTS pueblos_territorio (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pueblo_norm   text NOT NULL UNIQUE,
  pueblo        text NOT NULL,
  territorio_id uuid REFERENCES territorios(id),   -- null = sin territorio (por ejemplo, Oficina)
  asignado_por  uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);

CREATE TABLE IF NOT EXISTS articulos_medicamento (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  articulo_norm  text NOT NULL UNIQUE,
  articulo       text NOT NULL,
  medicamento_id uuid REFERENCES medicamentos(id),  -- null = no es un medicamento del catálogo
  asignado_por   uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz
);

-- Para revertir (manual, solo con autorización):
-- DROP TABLE IF EXISTS articulos_medicamento; DROP TABLE IF EXISTS pueblos_territorio;
-- DROP TABLE IF EXISTS reportes_articulos_lineas; DROP TABLE IF EXISTS reportes_articulos;
