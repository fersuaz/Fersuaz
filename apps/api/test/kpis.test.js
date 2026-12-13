import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { agruparKpis } from '../src/kpis.js';
import { completarRevision } from './ayuda/revision.js';

const L = (x) => ({ tipo: 'receta', docId: 'r1', provincia: 'Espaillat', municipio: 'Moca', establecimientoId: 'e1', establecimiento: 'Hospital Ejemplo', medicoId: 'm1', medico: 'Dra. Ejemplo', especialidad: 'Pediatría',
  cargadoPorId: 'u1', cargadoPor: 'Promotora Ejemplo', rol: 'Promotora', farmaciaId: null, farmacia: null, medicamentoId: 'a', medicamento: 'A', cajas: 1, monto: 100, ...x });

test('KPI: suma por dimensión, cuenta documentos una vez y respeta los filtros', () => {
  const lineas = [
    L({ cajas: 2, monto: 200 }), L({ medicamentoId: 'b', medicamento: 'B', cajas: 1, monto: 50 }), // misma receta, dos medicamentos
    L({ docId: 'r2', medicoId: 'm2', medico: 'Dr. Otro', cajas: 1, monto: 100 }),
    L({ tipo: 'voucher', docId: 'v1', cargadoPorId: 'd1', cargadoPor: 'Dependiente Ejemplo', rol: 'Dependiente', farmaciaId: 'f1', farmacia: 'Farmacia Ejemplo', cajas: 0.5, monto: 300 }),
    L({ docId: 'r3', provincia: 'La Vega', municipio: 'Jarabacoa', establecimientoId: 'e2', establecimiento: 'Clínica Ejemplo', cajas: 3, monto: 300 }),
  ];
  const t = agruparKpis(lineas);
  assert.deepEqual(t.totales, { recetas: 3, vouchers: 1, cajasRecetadas: 7, volumenRecetado: 650, cajasVendidas: 0.5, montoVendido: 300, deficit: 0, medicos: 2, establecimientos: 2 });
  const esp = t.grupos.provincia.find((g) => g.id === 'Espaillat');
  assert.deepEqual([esp.recetas, esp.vouchers, esp.cajasRecetadas, esp.volumenRecetado, esp.montoVendido, esp.total], [2, 1, 4, 350, 300, 650]);
  assert.equal(t.grupos.provincia[0].id, 'Espaillat', 'ordenado por total');
  assert.equal(t.grupos.medico.find((g) => g.id === 'm1').masMovido, 'A');
  assert.equal(t.grupos.farmacia.length, 1, 'las recetas no tienen farmacia');
  assert.equal(t.grupos.cargadoPor.find((g) => g.id === 'd1').detalle, 'Dependiente');
  // Filtros combinados
  const f = agruparKpis(lineas, { fuente: 'recetas', provincia: 'Espaillat', medicamentoId: 'a' });
  assert.deepEqual([f.totales.recetas, f.totales.vouchers, f.totales.cajasRecetadas], [2, 0, 3]);
  assert.deepEqual(agruparKpis(lineas, { establecimientoId: 'e2' }).grupos.municipio.map((g) => g.nombre), ['Jarabacoa']);
});

test('KPI por API: solo aprobados, permisos y período', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const tok = {};
  try {
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'validada', fuente: 'manual' });
    for (const [k, props] of Object.entries({ dep: { role: 'dependiente', farmaciaId: far.id }, sup: { role: 'supervisor' }, pro: { role: 'representante', position: 'Promotora' } })) {
      await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), ...props });
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    const med = await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 600, unidadesPorCaja: 30, activo: true });
    const est = await data.insert('establecimientos', { tipo: 'hospital', nombre: 'Hospital Ejemplo', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual' });
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `f-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, 3, n, 7]).toString('base64') });
    const v1 = (await call('POST', '/api/vouchers', { fecha: '2026-11-10', foto: jpg(1), establecimientoId: est.id, items: [{ medicamentoId: med.id, forma: 'unidad', cantidad: 15 }] }, tok.dep)).body.item;
    await call('POST', '/api/vouchers', { fecha: '2026-11-11', foto: jpg(2), items: [{ medicamentoId: med.id, cantidad: 1, precio: 600 }] }, tok.dep); // pendiente: no cuenta
    assert.equal((await call('GET', '/api/reportes/kpis?desde=2026-11', null, tok.dep)).status, 403);
    assert.equal((await call('GET', '/api/reportes/kpis?desde=2026-12&hasta=2026-11', null, tok.sup)).status, 422);
    let k = (await call('GET', '/api/reportes/kpis?desde=2026-11', null, tok.sup)).body;
    assert.equal(k.totales.vouchers, 0, 'pendientes no cuentan');
    await completarRevision(data, call, tok.sup, 'vouchers', v1.id);
    assert.equal((await call('POST', `/api/vouchers/${v1.id}/aprobar`, {}, tok.sup)).status, 200);
    k = (await call('GET', '/api/reportes/kpis?desde=2026-10&hasta=2026-11', null, tok.sup)).body;
    assert.deepEqual([k.totales.vouchers, k.totales.cajasVendidas, k.totales.montoVendido], [1, 0.5, 345], 'voucher por unidad valorado al precio en farmacia (costo + 15 %)');
    // Sale del establecimiento donde se prescribió (La Vega), no de la provincia de la farmacia
    assert.deepEqual(k.grupos.provincia.map((g) => g.id), ['La Vega']);
    assert.equal(k.grupos.establecimiento[0].nombre, 'Hospital Ejemplo');
    assert.equal(k.grupos.farmacia[0].nombre, 'Farmacia Ejemplo');
    assert.equal(k.grupos.cargadoPor[0].detalle, 'Dependiente');
    assert.ok(k.opciones.medicamento.some((o) => o.id === med.id));
    assert.equal((await call('GET', `/api/reportes/kpis?desde=2026-11&provincia=Espaillat`, null, tok.sup)).body.totales.vouchers, 0);
    assert.equal((await call('GET', `/api/reportes/kpis?desde=2026-11&fuente=recetas`, null, tok.sup)).body.totales.vouchers, 0);
  } finally { server.close(); }
});
