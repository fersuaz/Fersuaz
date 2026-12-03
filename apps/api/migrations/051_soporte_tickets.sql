-- 051: Servicio al cliente. Tickets que abre cualquier usuario del panel; la administración y la gerencia los atienden.
-- La conversación va en `mensajes` (autor, texto, adjunto, fecha). Se guarda el rol y la posición de quien lo abrió
-- para filtrar (dependientes, médicos, finanzas, vendedores, etc.). Nada se borra: los tickets se cierran.
CREATE TABLE IF NOT EXISTS soporte_tickets (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  numero             integer NOT NULL,
  usuario_id         uuid NOT NULL REFERENCES users(id),
  nombre             text NOT NULL,
  rol                text NOT NULL,
  posicion           text,
  categoria          text NOT NULL,
  asunto             text NOT NULL,
  estado             text NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto', 'en_proceso', 'resuelto', 'cerrado')),
  mensajes           jsonb NOT NULL DEFAULT '[]'::jsonb,
  ultimo_mensaje_at  text,
  ultimo_de_gestion  boolean NOT NULL DEFAULT false,
  atendido_por       uuid REFERENCES users(id),
  resuelto_at        text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz
);
CREATE INDEX IF NOT EXISTS soporte_tickets_estado ON soporte_tickets (estado);
CREATE INDEX IF NOT EXISTS soporte_tickets_usuario ON soporte_tickets (usuario_id);

-- DOWN (solo con autorización):
-- DROP TABLE soporte_tickets;
