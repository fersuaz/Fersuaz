-- 059: Equipo del supervisor. Cada representante puede tener un supervisor (otro usuario con rol supervisor).
-- El supervisor con equipo asignado ve y revisa solo lo de su equipo; sin equipo, ve todo como antes. Aditiva.
ALTER TABLE users ADD COLUMN IF NOT EXISTS supervisor_id uuid REFERENCES users(id);
CREATE INDEX IF NOT EXISTS users_supervisor_idx ON users (supervisor_id);

-- DOWN (solo con autorización):
-- DROP INDEX IF EXISTS users_supervisor_idx; ALTER TABLE users DROP COLUMN supervisor_id;
