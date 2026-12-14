import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { claveBeneficiario } from '../src/pagos-excluidos.js';

test('clave del beneficiario', () => {
  assert.equal(claveBeneficiario({ tipo: 'dependiente', dependienteId: 'u1' }), 'dependiente:u1');
  assert.equal(claveBeneficiario({ tipo: 'farmacia', farmaciaId: 'f1' }), 'farmacia:f1');
  assert.equal(claveBeneficiario({ tipo: 'medico', medicoId: 'm1' }), 'medico:m1');
  assert.equal(claveBeneficiario({ tipo: 'medico' }), null);
});

test('reporte de pagos: excluir beneficiarios del pago sin borrar nada, y devolverlos', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-14T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: ph, role: 'finanzas' });
    await store.createUser({ fullName: 'Sup Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor' });
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', farmaciaId: far.id });
    await data.insert('cuentasBanco', { usuarioId: dep.id, banco: 'bhd', tipo: 'ahorro', numero: '1234567890', titular: 'Dependiente Ejemplo', identificacion: '001-0000000-1' });
    await data.insert('configuracion', { clave: 'comision_global', valor: { porcentaje: 10, periodo: 'mensual' } });
    const v = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-12-05', estado: 'aprobado', total: 2000, items: [{ medicamento: 'B', monto: 2000 }], decididoAt: '2026-12-06T14:00:00Z' });
    const tf = (await call('POST', '/api/auth/login', { email: 'f@x.do', password: 'clave123456' })).body.token;
    const ts = (await call('POST', '/api/auth/login', { email: 's@x.do', password: 'clave123456' })).body.token;
    const fila = (await call('GET', '/api/finanzas/reporte?estado=por_pagar', null, tf)).body.items.find((i) => i.tipo === 'dependiente');
    assert.equal(fila.beneficiarioClave, `dependiente:${dep.id}`);
    const b = [{ tipo: 'dependiente', id: dep.id, nombre: 'Dependiente Ejemplo' }];
    assert.equal((await call('POST', '/api/finanzas/excluidos', { beneficiarios: b, motivo: 'x' }, ts)).status, 403);
    assert.equal((await call('POST', '/api/finanzas/excluidos', { beneficiarios: b, motivo: ' ' }, tf)).status, 422, 'motivo obligatorio');
    assert.equal((await call('POST', '/api/finanzas/excluidos', { beneficiarios: b, motivo: 'Cuenta de ejemplo' }, tf)).body.excluidos, 1);
    // Sale del reporte y de Por pagar, aparece en la lista de excluidos y no se le puede pagar
    const r = (await call('GET', '/api/finanzas/reporte?estado=todo', null, tf)).body;
    assert.equal(r.items.some((i) => i.tipo === 'dependiente'), false);
    assert.equal(r.excluidos[0].motivo, 'Cuenta de ejemplo');
    assert.equal((await call('GET', '/api/finanzas/panel', null, tf)).body.porPagar.some((f) => f.dependienteId === dep.id), false);
    assert.equal((await call('POST', `/api/finanzas/acumulado/${dep.id}/pagar`, { destinatario: 'dependiente' }, tf)).status, 409);
    // No se borra nada: el voucher sigue aprobado
    assert.equal((await data.get('vouchers', v.id)).estado, 'aprobado');
    // Devolver: vuelve al reporte y se puede pagar
    assert.equal((await call('POST', `/api/finanzas/excluidos/dependiente:${dep.id}/devolver`, {}, tf)).status, 200);
    assert.ok((await call('GET', '/api/finanzas/reporte?estado=por_pagar', null, tf)).body.items.some((i) => i.tipo === 'dependiente'));
    assert.equal((await call('POST', `/api/finanzas/acumulado/${dep.id}/pagar`, { destinatario: 'dependiente', monto: 200 }, tf)).status, 200);
  } finally { server.close(); }
});
