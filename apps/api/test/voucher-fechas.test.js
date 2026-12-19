import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('vouchers: solo del mes en curso, después del último pago; los pendientes de fechas ya pagadas se pueden aprobar', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const app = createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-19T15:00:00Z') });
  const server = createServer(app).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'activa' });
    const dep = await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'dependiente', farmaciaId: f.id });
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    const td = (await call('POST', '/api/auth/login', { email: 'd@x.do', password: 'clave123456' })).body.token;
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const a = await data.insert('medicamentos', { nombre: 'Jarabe Ejemplo', precio: 100, activo: true });
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `v-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n]).toString('base64') });
    const items = [{ medicamentoId: a.id, cantidad: 1, precio: 100 }];
    // Otro mes: no.
    const nov = await call('POST', '/api/vouchers', { fecha: '2026-11-28', foto: jpg(1), items }, td);
    assert.equal(nov.status, 422); assert.match(nov.body.error, /solo se cargan vouchers de diciembre/);
    // Pendiente del 15 antes del pago; FERSUAZ paga "hasta el 13" con otro voucher.
    const pend = (await call('POST', '/api/vouchers', { fecha: '2026-12-12', foto: jpg(2), items }, td)).body.item;
    await data.insert('cierres', { dependienteId: dep.id, periodo: 'hasta-2026-12-13', desde: '2026-12-01', hasta: '2026-12-13', voucherIds: ['otro'], comision: 10, pagadoAt: '2026-12-13T15:00:00Z' });
    // Desde el 14.
    const viejo = await call('POST', '/api/vouchers', { fecha: '2026-12-13', foto: jpg(3), items }, td);
    assert.equal(viejo.status, 422); assert.match(viejo.body.error, /desde el 14 de diciembre/);
    assert.equal((await call('POST', '/api/vouchers', { fecha: '2026-12-14', foto: jpg(4), items }, td)).status, 201);
    assert.deepEqual(await (await fetch(`${url}/api/vouchers/fechas-carga`, { headers: { authorization: `Bearer ${td}` } })).json(), { desde: '2026-12-14', hasta: '2026-12-19', ultimoPago: '2026-12-13' });
    // El pendiente del 12 no entró en ese pago: se aprueba y va al próximo.
    const ap = await call('POST', `/api/vouchers/${pend.id}/aprobar`, {}, tg);
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
  } finally { server.close(); }
});
