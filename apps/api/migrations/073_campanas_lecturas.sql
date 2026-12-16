-- 073: lectura de campañas. Guarda quién abrió cada campaña y cuándo ({ usuarioId: fecha ISO }),
-- para el indicador de Marketing: enviados, leídos, quién leyó y quién no. Aditiva.
ALTER TABLE campanas ADD COLUMN IF NOT EXISTS lecturas jsonb NOT NULL DEFAULT '{}'::jsonb;

-- DOWN (manual, solo con autorización)
-- ALTER TABLE campanas DROP COLUMN lecturas;
