-- 070: Al pasar inventario se guarda lo que la farmacia tenía (colocado + lo que había), lo que vendió y cuánto sin voucher.
-- Alimenta "Lo que más venden mis farmacias" del vendedor. Aditiva.
ALTER TABLE inventario ADD COLUMN IF NOT EXISTS colocado integer;
ALTER TABLE inventario ADD COLUMN IF NOT EXISTS vendido integer;
ALTER TABLE inventario ADD COLUMN IF NOT EXISTS sin_voucher integer;

-- El vendedor también escribe a mano lo que coloca (fuente 'manual').
ALTER TABLE ventas_farmacia DROP CONSTRAINT IF EXISTS ventas_farmacia_fuente_check;
ALTER TABLE ventas_farmacia ADD CONSTRAINT ventas_farmacia_fuente_check CHECK (fuente IN ('plantilla', 'ia', 'pedido', 'manual'));

-- Para revertir (manual, solo con autorización):
-- ALTER TABLE ventas_farmacia DROP CONSTRAINT ventas_farmacia_fuente_check;
-- ALTER TABLE ventas_farmacia ADD CONSTRAINT ventas_farmacia_fuente_check CHECK (fuente IN ('plantilla', 'ia', 'pedido'));
-- ALTER TABLE inventario DROP COLUMN IF EXISTS sin_voucher, DROP COLUMN IF EXISTS vendido, DROP COLUMN IF EXISTS colocado;
