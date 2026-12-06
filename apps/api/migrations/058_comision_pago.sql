-- 058: Pago de la comisión de un período cerrado de la dependiente. Se paga a la dependiente o a su farmacia
-- (el monto es el mismo; cambia el destinatario). Un pago registrado no se borra. Aditiva.
ALTER TABLE cierres_comision ADD COLUMN IF NOT EXISTS pagado_at text;
ALTER TABLE cierres_comision ADD COLUMN IF NOT EXISTS pagado_por uuid REFERENCES users(id);
ALTER TABLE cierres_comision ADD COLUMN IF NOT EXISTS pago_referencia text;
ALTER TABLE cierres_comision ADD COLUMN IF NOT EXISTS pago_destinatario text CHECK (pago_destinatario IN ('dependiente', 'farmacia'));
ALTER TABLE cierres_comision ADD COLUMN IF NOT EXISTS pago_cuenta jsonb;

-- DOWN (solo con autorización):
-- ALTER TABLE cierres_comision DROP COLUMN pagado_at, DROP COLUMN pagado_por, DROP COLUMN pago_referencia, DROP COLUMN pago_destinatario, DROP COLUMN pago_cuenta;
