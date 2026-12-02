-- 047: Desempeño Comercial. Reportes mensuales "Logros de Ventas: Territorios" (Excel o PDF) y sus líneas.
-- Cada carga es una versión; publicar una nueva deja la anterior como "reemplazado" (no se borra).
-- Se guarda el archivo original (clave en el almacén privado) y lo procesado para auditoría.
CREATE TABLE IF NOT EXISTS reportes_ventas (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periodo         text NOT NULL CHECK (periodo ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  version         integer NOT NULL CHECK (version >= 1),
  estado          text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'publicado', 'reemplazado', 'descartado')),
  archivo_nombre  text NOT NULL,
  archivo_tipo    text NOT NULL,
  archivo_clave   text NOT NULL,
  archivo_hash    text NOT NULL,
  archivo_tam     integer NOT NULL,
  resumen         jsonb NOT NULL DEFAULT '{}'::jsonb,   -- totales, validaciones (errores y avisos), período del archivo
  cargado_por     uuid NOT NULL REFERENCES users(id),
  publicado_por   uuid REFERENCES users(id),
  publicado_at    timestamptz,
  descartado_por  uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz,
  UNIQUE (periodo, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS reportes_ventas_un_publicado ON reportes_ventas (periodo) WHERE estado = 'publicado';

CREATE TABLE IF NOT EXISTS reportes_ventas_lineas (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporte_id       uuid NOT NULL REFERENCES reportes_ventas(id),
  territorio_id    uuid REFERENCES territorios(id),
  codigo           text NOT NULL,
  nombre_archivo   text NOT NULL,
  venta_bruta      numeric(14,2) NOT NULL,
  generico         numeric(14,2) NOT NULL DEFAULT 0,
  populares        numeric(14,2) NOT NULL DEFAULT 0,
  suministro       numeric(14,2) NOT NULL DEFAULT 0,
  nota_credito     numeric(14,2) NOT NULL DEFAULT 0,
  neta_etica       numeric(14,2) NOT NULL,   -- bruta − genérico − populares − suministro − NC (visitadores y promotores)
  neta_vendedor    numeric(14,2) NOT NULL,   -- bruta − NC (vendedores)
  objetivo_archivo numeric(14,2),
  calificacion_archivo text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz,
  UNIQUE (reporte_id, codigo)
);
CREATE INDEX IF NOT EXISTS reportes_ventas_lineas_terr ON reportes_ventas_lineas (territorio_id);

-- DOWN (solo con autorización):
-- DROP TABLE reportes_ventas_lineas; DROP TABLE reportes_ventas;
