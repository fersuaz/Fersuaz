-- 049: permitir el tipo "farmacia" en establecimientos (médicos que consultan o recetan desde una farmacia).
-- Solo amplía la lista de tipos permitidos; no cambia ni borra datos.
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'establecimientos'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%tipo%consultorio%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE establecimientos DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE establecimientos ADD CONSTRAINT establecimientos_tipo_check
  CHECK (tipo IN ('clinica', 'hospital', 'unap', 'cpn', 'diagnostico', 'consultorio', 'farmacia'));

-- DOWN (solo con autorización y si no hay establecimientos tipo farmacia):
-- ALTER TABLE establecimientos DROP CONSTRAINT establecimientos_tipo_check;
-- ALTER TABLE establecimientos ADD CONSTRAINT establecimientos_tipo_check CHECK (tipo IN ('clinica','hospital','unap','cpn','diagnostico','consultorio'));
