-- 055: Día de pago personalizado por médico (mensual y rango). Vacío = la regla general: 4.ª semana del
-- mes siguiente (del 22 al 28). Aditiva.
ALTER TABLE aporte_participaciones ADD COLUMN IF NOT EXISTS dia_pago integer CHECK (dia_pago BETWEEN 1 AND 28);

-- DOWN (solo con autorización):
-- ALTER TABLE aporte_participaciones DROP COLUMN dia_pago;
