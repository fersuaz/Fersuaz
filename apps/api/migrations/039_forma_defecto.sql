-- Cómo se indica por defecto un producto en recetas y vouchers: caja o unidades sueltas. Vacío = caja.
ALTER TABLE medicamentos ADD COLUMN IF NOT EXISTS forma_defecto text CHECK (forma_defecto IS NULL OR forma_defecto IN ('caja', 'unidad'));
-- Productos que la gerencia pidió en unidades por defecto (Acetafer 500, 750 y 300 supositorio, Pincell, Zitrosay,
-- Ciprosay, Pirox, Metro 500, Metro Plus y Daxilina compuesto).
UPDATE medicamentos SET forma_defecto = 'unidad'
 WHERE forma_defecto IS NULL AND (
   lower(nombre) ~ '^\s*acetafer' OR lower(nombre) ~ '^\s*pincel' OR lower(nombre) ~ '^\s*zitrosay' OR lower(nombre) ~ '^\s*ciprosay'
   OR lower(nombre) ~ '^\s*pirox' OR lower(nombre) ~ '^\s*metro\s*-?\s*(500|plus)' OR lower(nombre) ~ '^\s*daxilina\s+compuest');
-- Revertir: ALTER TABLE medicamentos DROP COLUMN forma_defecto;
