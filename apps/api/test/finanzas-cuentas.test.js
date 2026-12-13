import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuentasEfectivas } from '../src/finanzas.js';

test('cuentas: la de "Tu cuenta de banco" vale para la farmacia (si está a su nombre) y para el médico con cuenta', () => {
  const farmacias = [{ id: 'f1', nombre: 'Farmacia Hollywood' }, { id: 'f2', nombre: 'Farmacia Ejemplo' }, { id: 'f3', nombre: 'Farmacia Tres' }];
  const usuarios = [{ id: 'u1', role: 'dependiente', farmaciaId: 'f1' }, { id: 'u2', role: 'dependiente', farmaciaId: 'f2' }, { id: 'u3', role: 'medico' }, { id: 'u4', role: 'dependiente', farmaciaId: 'f3' }];
  const medicos = [{ id: 'm1', usuarioId: 'u3' }];
  const cuentas = [
    { id: 'c1', usuarioId: 'u1', banco: 'banreservas', numero: '9602827098', titular: 'FARMACIA HOLLYWOOD' },
    { id: 'c2', usuarioId: 'u2', banco: 'bhd', numero: '111', titular: 'Ana Ejemplo Pérez' },
    { id: 'c3', usuarioId: 'u3', banco: 'popular', numero: '222', titular: 'Dr. Ejemplo' },
    { id: 'c4', usuarioId: 'u4', banco: 'bhd', numero: '333', titular: 'Farmacia Tres SRL' },
    { id: 'c5', farmaciaId: 'f3', banco: 'popular', numero: '444', titular: 'Farmacia Tres SRL' },
  ];
  const out = cuentasEfectivas(cuentas, { usuarios, medicos, farmacias });
  assert.equal(out.find((c) => c.farmaciaId === 'f1')?.numero, '9602827098', 'a nombre de la farmacia: sirve para pagarle');
  assert.equal(out.find((c) => c.farmaciaId === 'f2'), undefined, 'a nombre de la persona: no es la cuenta de la farmacia');
  assert.equal(out.find((c) => c.medicoId === 'm1')?.numero, '222', 'el médico que guardó su cuenta en el portal');
  assert.deepEqual(out.filter((c) => c.farmaciaId === 'f3').map((c) => c.numero), ['444'], 'la cuenta guardada para la farmacia tiene prioridad');
  assert.equal(out.find((c) => c.usuarioId === 'u2')?.numero, '111', 'la de la dependiente sigue siendo suya');
});
