-- 077: Banner de ventas para directivos. Cada actualización guarda las ventas del reporte de territorios publicado
-- (venta bruta − nota de crédito), los pedidos pendientes escritos a mano (solo alimentan este banner), la meta,
-- la imagen del banner y los envíos por correo. Nada se borra: cada actualización es una fila nueva.
-- La lista de correos vive en `configuracion` (clave 'banner_ventas'). Aditiva.
CREATE TABLE IF NOT EXISTS banner_ventas (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  periodo         text NOT NULL,                          -- AAAA-MM
  fecha_corte     text NOT NULL,                          -- AAAA-MM-DD (día de la actualización, hora RD)
  reporte_id      uuid REFERENCES reportes_ventas(id),
  reporte_version integer,
  ventas_reporte  numeric(14,2) NOT NULL,                 -- bruta − nota de crédito del reporte publicado
  pendientes      numeric(14,2) NOT NULL DEFAULT 0 CHECK (pendientes >= 0),
  meta            numeric(14,2) CHECK (meta IS NULL OR meta > 0),
  titulo          text,
  pie             text,
  imagen          jsonb,                                  -- { clave, tipo, tam }
  envios          jsonb NOT NULL DEFAULT '[]'::jsonb,     -- [{ fecha, por, enviados, fallidos }]
  creado_por      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz
);
CREATE INDEX IF NOT EXISTS banner_ventas_periodo ON banner_ventas (periodo, created_at);

-- Para revertir (manual, solo con autorización):
-- DROP TABLE IF EXISTS banner_ventas;
