-- 057: Sexo del usuario (F o M) para el saludo de los correos: Sr./Sra. y, en médicos, Dr./Dra.
-- Se pide al crear la cuenta; quienes ya estaban lo completan en su perfil. Aditiva.
ALTER TABLE users ADD COLUMN IF NOT EXISTS sexo text CHECK (sexo IN ('F', 'M'));

-- DOWN (solo con autorización):
-- ALTER TABLE users DROP COLUMN sexo;
