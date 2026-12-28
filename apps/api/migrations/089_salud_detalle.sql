-- Errores del servidor con su causa (28/12/2026): tipo de error, mensaje sin datos personales y archivo:línea del código.
-- Así la administración ve por qué falló algo (por ejemplo, un registro) sin entrar a los registros de DigitalOcean. Solo agrega.
ALTER TABLE salud_eventos ADD COLUMN IF NOT EXISTS detalle text;
-- Para revertir: ALTER TABLE salud_eventos DROP COLUMN detalle;
