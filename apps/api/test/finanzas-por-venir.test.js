import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';


test('reporte de pagos: comisiones en curso de dependientes (vouchers aprobados sin cerrar) y lo que viene', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: ph, role: 'finanzas' });
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', farmaciaId: far.id });
    await data.insert('configuracion', { clave: 'comision_global', valor: { porcentaje: 10, periodo: 'mensual' } });
    // Ejemplo: dos vouchers aprobados sin cerrar (RD$1,500 + RD$2,500), uno pendiente y uno ya cerrado.
    const v1 = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-12-02', estado: 'aprobado', total: 1500, items: [{ medicamento: 'A', monto: 1500 }], decididoAt: '2026-12-03T14:00:00Z' });
    await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-12-05', estado: 'aprobado', total: 2500, items: [{ medicamento: 'B', monto: 2500 }], decididoAt: '2026-12-06T14:00:00Z' });
    await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-12-06', estado: 'pendiente', total: 900, items: [{ medicamento: 'C', monto: 900 }] });
    const vc = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-11-10', estado: 'aprobado', total: 700, items: [{ medicamento: 'A', monto: 700 }] });
    await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-11', desde: '2026-11-01', hasta: '2026-11-30', ventas: 700, porcentaje: 10, comision: 70, voucherIds: [vc.id] });
    const tf = (await call('POST', '/api/auth/login', { email: 'f@x.do', password: 'clave123456' })).body.token;

    const venir = (await call('GET', '/api/finanzas/reporte?estado=por_venir', null, tf)).body;
    const x = venir.items.find((i) => i.id === `encurso:${dep.id}`);
    assert.deepEqual([x.tipo, x.ventas, x.pct, x.neto, x.estado, x.cuando], ['dependiente', 4000, 10, 400, 'por_venir', 'Al cerrar el período en Comisiones']);
    assert.equal(x.fechaAprobacion, '2026-12-06');
    const todo = (await call('GET', '/api/finanzas/reporte?estado=todo', null, tf)).body;
    assert.deepEqual(todo.items.filter((i) => i.tipo === 'dependiente').map((i) => i.neto).sort((a, b) => a - b), [70, 400], 'el cierre listo y lo que está en curso');
    // Resumen: lo en curso suma al volumen, a las comisiones y a lo pendiente.
    const d = todo.resumen.porTipo.find((t) => t.tipo === 'Vouchers de dependientes');
    assert.deepEqual([d.volumen, d.comisiones, d.pendiente, d.enCurso], [4700, 470, 470, 400]);
    assert.equal((await call('GET', '/api/finanzas/reporte?estado=otro', null, tf)).status, 422);
    assert.ok(v1.id);
  } finally { server.close(); }
});
