-- Corrige "Error interno" al registrarse un médico con un lugar de trabajo nuevo (28/12/2026): el código guarda esos
-- lugares con fuente 'registro', pero la regla de la tabla solo permitía 'manual', 'excel' y 'google'.
-- Solo amplía los valores permitidos; no cambia ni borra datos.
ALTER TABLE establecimientos DROP CONSTRAINT IF EXISTS establecimientos_fuente_check;
ALTER TABLE establecimientos ADD CONSTRAINT establecimientos_fuente_check CHECK (fuente IN ('manual', 'excel', 'google', 'registro'));
-- Para revertir (solo si no hay filas con fuente 'registro'):
-- ALTER TABLE establecimientos DROP CONSTRAINT establecimientos_fuente_check;
-- ALTER TABLE establecimientos ADD CONSTRAINT establecimientos_fuente_check CHECK (fuente IN ('manual', 'excel', 'google'));
