-- Bandeja de recetas (01/01/2027): fotos compartidas desde WhatsApp (menú Compartir del iPhone con un Atajo, Android
-- con la app instalada, o el número de WhatsApp de FERSUAZ) que esperan a cargarse como recetas. Solo agrega.
CREATE TABLE IF NOT EXISTS bandeja_recetas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id  uuid NOT NULL REFERENCES users(id),
  adjunto     jsonb NOT NULL,             -- { clave, tipo, tamano, nombre }
  huella      text,                       -- sha256 de la foto
  origen      text NOT NULL DEFAULT 'web', -- web | atajo | android | whatsapp
  remitente   text,                       -- número de WhatsApp que la envió (solo origen whatsapp)
  mensaje_id  text,                       -- id del mensaje de WhatsApp (evita duplicados si Meta reenvía)
  estado      text NOT NULL DEFAULT 'pendiente', -- pendiente | cargada | repetida | descartada
  receta_id   uuid,
  motivo      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz
);
CREATE INDEX IF NOT EXISTS bandeja_recetas_usuario ON bandeja_recetas (usuario_id, estado);

-- Para revertir: DROP TABLE bandeja_recetas;
