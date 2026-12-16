-- 078: Cargo de las cuentas de farmacia. Al registrarse como dependiente se elige Dependiente o Encargado.
-- El encargado solo carga el reporte de ventas de la farmacia (Excel o PDF). Se guarda en users.position,
-- que ya existía para los representantes: se amplía la lista permitida. No cambia ningún dato existente.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'users'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%position%' LOOP
    EXECUTE format('ALTER TABLE users DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE users ADD CONSTRAINT users_position_check CHECK (position IN ('Visitador', 'PVC', 'Vendedor', 'Promotora', 'Dependiente', 'Encargado'));

-- DOWN (manual, solo con autorización; antes, cambiar a NULL los cargos Dependiente/Encargado)
-- ALTER TABLE users DROP CONSTRAINT users_position_check;
-- ALTER TABLE users ADD CONSTRAINT users_position_check CHECK (position IN ('Visitador','PVC','Vendedor','Promotora'));
