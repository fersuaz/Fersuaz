-- Close-Up (28/12/2026): solo cuentan los mercados con nombre comercial de FERSUAZ (Ketoflax, Acetafer…), no los que
-- Close-Up nombra por molécula (Azitromicina, Ciprofloxacina…). La gestión puede decidir cada mercado a mano:
-- aplica = true (sí es nuestro), false (no aplica) o NULL (lo decide el sistema). Solo agrega una columna.
ALTER TABLE closeup_mercados ADD COLUMN IF NOT EXISTS aplica boolean;
-- Para revertir: ALTER TABLE closeup_mercados DROP COLUMN aplica;
