-- 054: Corte de aportes ("empezar desde cero"). Los meses antes de corte_mes quedan saldados en el historial:
-- no cuentan como por pagar ni como pendientes. No se borra ningún periodo ni pago (movimientos auditables).
-- Aditiva.
ALTER TABLE aporte_participaciones ADD COLUMN IF NOT EXISTS corte_mes text CHECK (corte_mes ~ '^\d{4}-(0[1-9]|1[0-2])$');
ALTER TABLE aporte_participaciones ADD COLUMN IF NOT EXISTS corte_motivo text;
ALTER TABLE aporte_participaciones ADD COLUMN IF NOT EXISTS corte_por uuid REFERENCES users(id);
ALTER TABLE aporte_participaciones ADD COLUMN IF NOT EXISTS corte_at text;
-- Médicos duplicados que se unieron a su ficha original (al registrarse con la misma cuenta de banco).
ALTER TABLE medicos ADD COLUMN IF NOT EXISTS fusionado_con uuid REFERENCES medicos(id);

-- DOWN (solo con autorización):
-- ALTER TABLE aporte_participaciones DROP COLUMN corte_mes, DROP COLUMN corte_motivo, DROP COLUMN corte_por, DROP COLUMN corte_at;
-- ALTER TABLE medicos DROP COLUMN fusionado_con;
