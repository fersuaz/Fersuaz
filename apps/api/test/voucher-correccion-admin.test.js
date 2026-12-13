import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('la administración corrige un voucher ya aprobado (no si ya se pagó); el cierre sin pagar se recalcula', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Admin Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: ph, role: 'administrador' });
    await store.createUser({ fullName: 'Super Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor' });
    const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente' });
    const med = await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 100, activo: true });
    const v1 = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-12-02', estado: 'aprobado', total: 117, items: [{ medicamentoId: med.id, medicamento: 'Tableta Ejemplo', cantidad: 3, precio: 39, monto: 117 }] });
    const v2 = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-11-02', estado: 'aprobado', total: 500, items: [{ medicamentoId: med.id, medicamento: 'Tableta Ejemplo', cantidad: 5, precio: 100, monto: 500 }] });
    const c1 = await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-12', ventas: 117, porcentaje: 10, comision: 11.7, voucherIds: [v1.id] });
    await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-11', ventas: 500, porcentaje: 10, comision: 50, voucherIds: [v2.id], pagadoAt: '2026-12-01T12:00:00Z' });
    const ta = (await call('POST', '/api/auth/login', { email: 'a@x.do', password: 'clave123456' })).body.token;
    const ts = (await call('POST', '/api/auth/login', { email: 's@x.do', password: 'clave123456' })).body.token;
    const items = [{ medicamentoId: med.id, cantidad: 3, precio: 39 }, { medicamentoId: med.id, cantidad: 1, precio: 291.46 }];
    assert.equal((await call('POST', `/api/vouchers/${v1.id}/completar`, { items }, ts)).status, 409, 'solo la administración o la gerencia corrigen uno aprobado');
    const r = await call('POST', `/api/vouchers/${v1.id}/completar`, { items }, ta);
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.item.total, r.body.item.estado], [408.46, 'aprobado']);
    const c = await data.get('cierres', c1.id);
    assert.deepEqual([c.ventas, c.comision], [408.46, 40.85], 'el cierre sin pagar se recalcula');
    const pagado = await call('POST', `/api/vouchers/${v2.id}/completar`, { items }, ta);
    assert.equal(pagado.status, 409, 'un voucher ya pagado no se cambia');
    assert.match(pagado.body.error, /ajuste/);
  } finally { server.close(); }
});
