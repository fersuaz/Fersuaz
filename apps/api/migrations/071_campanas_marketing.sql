-- 071: Marketing. Campañas que llegan a la campana y al correo de los grupos elegidos (dependientes, médicos,
-- representantes por posición, supervisores o todos), con banner opcional en el panel. No se borran: se archivan.
-- Las campañas de producto guardan la revisión médica. Las redes sociales y los documentos legales usan la tabla
-- configuracion (claves marketing_redes, legal_terminos, legal_privacidad). Aditiva.
CREATE TABLE IF NOT EXISTS campanas (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo           text NOT NULL,
  mensaje          text NOT NULL,
  enlace           text,
  tipo             text NOT NULL DEFAULT 'informativa' CHECK (tipo IN ('informativa', 'producto')),
  grupos           jsonb NOT NULL DEFAULT '[]'::jsonb,   -- ['dependientes', 'medicos', 'rep:Visitador', ...]
  banner           jsonb,                                -- { clave, tipo, nombre }
  mostrar_banner   boolean NOT NULL DEFAULT false,
  banner_hasta     text,                                 -- AAAA-MM-DD
  revision_medica  jsonb,                                -- { revisor, fecha, registradaPor }
  estado           text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'enviada', 'archivada')),
  destinatarios    jsonb NOT NULL DEFAULT '[]'::jsonb,   -- ids de usuarios a los que se envió
  total            integer NOT NULL DEFAULT 0,
  enviada_at       text,                                 -- ISO
  enviada_por      uuid REFERENCES users(id),
  creado_por       uuid REFERENCES users(id),
  actualizado_por  uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz
);
CREATE INDEX IF NOT EXISTS campanas_estado ON campanas (estado);

-- Para revertir (manual, solo con autorización):
-- DROP TABLE IF EXISTS campanas;
