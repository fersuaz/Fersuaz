-- 062: los códigos por correo sirven para dos cosas: verificar el correo y recuperar la contraseña.
-- Aditiva: los códigos que ya existen quedan como 'verificar'.
ALTER TABLE codigos_correo ADD COLUMN IF NOT EXISTS proposito text NOT NULL DEFAULT 'verificar';
-- DOWN (solo con autorización):
-- ALTER TABLE codigos_correo DROP COLUMN proposito;
