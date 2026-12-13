import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { situacion, filaConteo, nivel } from '../src/inventario-zona.js';

test('conteo: colocados 10 Tio-Dex, hay 8 → vendió 2; con 1 en vouchers, 1 sin voucher', () => {
  const st = situacion({ ventas: [{ fecha: '2026-11-28', unidades: 10, factura: 'Ejemplo 0012' }], vouchers: [{ fecha: '2026-12-02', unidades: 1 }] });
  assert.deepEqual([st.base, st.colocadoDesde, st.inicial, st.voucher, st.deberia, st.referencia], [0, 10, 10, 1, 9, 10]);
  const r = filaConteo({ inicial: st.inicial, voucher: st.voucher, hay: 8 });
  assert.deepEqual([r.vendio, r.sinVoucher, r.estado], [2, 1, 'bien']);
  assert.equal(filaConteo({ inicial: 10, voucher: 0, hay: 0 }).estado, 'agotado');
  assert.equal(filaConteo({ inicial: 10, voucher: 0, hay: 3 }).estado, 'poco', '25 % de 10 redondea a 3');
  assert.equal(filaConteo({ inicial: 10, voucher: 0, hay: 4 }).estado, 'bien');
  assert.deepEqual([filaConteo({ inicial: 5, voucher: 0, hay: 7 }).vendio, filaConteo({ inicial: 5, voucher: 0, hay: 7 }).sobra], [0, 2], 'hay más de lo esperado: no vendió');
  assert.equal(nivel(null, 10), 'sin_contar');
});

test('conteo: lo que había en el último conteo + lo colocado después; los vouchers cuentan desde el conteo', () => {
  const st = situacion({
    registros: [{ fuente: 'conteo', fechaCorte: '2026-12-03', unidades: 3, colocado: 10, createdAt: '2026-12-03T15:00:00Z' }],
    ventas: [{ fecha: '2026-11-28', unidades: 10, createdAt: '2026-11-28T10:00:00Z' }, { fecha: '2026-12-05', unidades: 6, createdAt: '2026-12-05T10:00:00Z' }],
    vouchers: [{ fecha: '2026-12-01', unidades: 4 }, { fecha: '2026-12-06', unidades: 2 }],
  });
  assert.deepEqual([st.base, st.colocadoDesde, st.inicial, st.voucher, st.deberia, st.referencia], [3, 6, 9, 2, 7, 9]);
  const sinNueva = situacion({ registros: [{ fuente: 'conteo', fechaCorte: '2026-12-03', unidades: 2, colocado: 10 }], ventas: [{ fecha: '2026-11-28', unidades: 10 }] });
  assert.deepEqual([sinNueva.referencia, nivel(sinNueva.deberia, sinNueva.referencia)], [10, 'poco'], 'sin colocación nueva, la referencia es lo que tenía al contar');
  const dosConteos = situacion({ registros: [{ fuente: 'conteo', fechaCorte: '2026-12-03', unidades: 0, colocado: 6 }, { fuente: 'conteo', fechaCorte: '2026-12-10', unidades: 0, colocado: 0 }], ventas: [{ fecha: '2026-11-28', unidades: 6 }] });
  assert.deepEqual([dosConteos.referencia, dosConteos.deberia], [6, 0], 'contar otra vez en 0 no borra lo que hay que reponer');
});

test('API: el vendedor coloca, la promotora cuenta, el vendedor recibe qué reponer y cada voucher aprobado avisa la venta', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-12T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo Central', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    const tio = await data.insert('medicamentos', { nombre: 'Tio-Dex', precio: 100, activo: true });
    const cip = await data.insert('medicamentos', { nombre: 'Ciprosay 500 mg', precio: 200, activo: true });
    const vend = await mk('vend', 'representante', { position: 'Vendedor' }); const promo = await mk('promo', 'representante', { position: 'Promotora' });
    const vis = await mk('vis', 'representante', { position: 'Visitador' }); const adm = await mk('adm', 'administrador');
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id });
    for (const r of [vend, promo, vis]) await data.insert('zonas', { representanteId: r.u.id, provincias: ['La Vega'], municipios: {}, excluidos: [] });
    // 1. El vendedor coloca 10 Tio-Dex y 6 Ciprosay (factura escrita a mano).
    const venta = await call('POST', '/api/ventas/confirmar', { fuente: 'manual', filas: [{ farmaciaId: f.id, medicamentoId: tio.id, unidades: 10, fecha: '2026-11-28', factura: 'Ejemplo 0012' }, { farmaciaId: f.id, medicamentoId: cip.id, unidades: 6, fecha: '2026-11-28', factura: 'Ejemplo 0012' }] }, vend.t);
    assert.equal(venta.status, 201, JSON.stringify(venta.body));
    // 2. La promotora ve por defecto lo colocado.
    const fa = (await call('GET', `/api/inventario/farmacia/${f.id}`, null, promo.t)).body;
    assert.deepEqual(fa.items.map((x) => [x.medicamento, x.inicial, x.deberia]), [['Ciprosay 500 mg', 6, 6], ['Tio-Dex', 10, 10]]);
    assert.equal((await call('GET', `/api/inventario/farmacia/${f.id}`, null, dep.t)).status, 403);
    // 3. Un voucher aprobado de 1 Tio-Dex avisa la venta al vendedor, visitador y promotora.
    const v = await data.insert('vouchers', { dependienteId: dep.u.id, fecha: '2026-12-02', estado: 'pendiente', total: 100, items: [{ medicamentoId: tio.id, medicamento: 'Tio-Dex', cantidad: 1, monto: 100 }] });
    assert.equal((await call('POST', `/api/vouchers/${v.id}/aprobar`, {}, adm.t)).status, 200);
    assert.equal((await data.get('vouchers', v.id)).nota, 'Voucher aprobado por FERSUAZ', 'aprobar sin comentario deja la nota por defecto');
    await new Promise((r) => setTimeout(r, 150));
    for (const r of [vend, promo, vis]) {
      const ns = (await call('GET', '/api/notificaciones', null, r.t)).body.items ?? [];
      assert.ok(ns.some((x) => x.titulo === 'Venta en Farmacia Ejemplo Central' && /1 Tio-Dex \(quedan 9\)/.test(x.texto)), `aviso de venta a ${r.u.fullName}`);
    }
    // 4. La promotora cuenta: 8 Tio-Dex, 0 Ciprosay → vendió 2 + 6; reponer Ciprosay.
    const c = await call('POST', '/api/inventario/conteo', { farmaciaId: f.id, items: [{ medicamentoId: tio.id, unidades: 8 }, { medicamentoId: cip.id, unidades: 0 }] }, promo.t);
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.deepEqual([c.body.vendio, c.body.sinVoucher, c.body.reponer.map((x) => x.medicamento)], [8, 7, ['Ciprosay 500 mg']]);
    const nv = (await call('GET', '/api/notificaciones', null, vend.t)).body.items ?? [];
    assert.ok(nv.some((x) => x.titulo === 'Inventario de Farmacia Ejemplo Central' && /Reponer: Ciprosay 500 mg \(agotado\)/.test(x.texto)));
    const lc = (await call('GET', '/api/inventario/farmacias', null, promo.t)).body.items;
    assert.deepEqual(lc.map((x) => [x.nombre, x.colocados, x.porContar, x.agotados]), [['Farmacia Ejemplo Central', 2, false, 1]]);
    // 5. Reposición y lo que más vende, para el vendedor.
    const rep = (await call('GET', '/api/inventario/reposicion?mes=2026-12', null, vend.t)).body;
    assert.deepEqual(rep.reponer.map((x) => [x.medicamento, x.hay, x.sugerido, x.estado]), [['Ciprosay 500 mg', 0, 6, 'agotado']]);
    assert.deepEqual(rep.masVendidos.map((x) => [x.medicamento, x.unidades]), [['Ciprosay 500 mg', 6], ['Tio-Dex', 2]]);
    // Al volver a contar, lo de antes cuenta como lo que había.
    const fa2 = (await call('GET', `/api/inventario/farmacia/${f.id}`, null, vis.t)).body;
    assert.deepEqual(fa2.items.find((x) => x.medicamento === 'Tio-Dex').inicial, 8);
  } finally { server.close(); }
});
