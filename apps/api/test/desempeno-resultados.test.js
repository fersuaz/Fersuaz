import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { indicadores, calificacion, repartir, resumenComparacion, netaSegun, modoDe, mesAnterior } from '../src/desempeno-calculo.js';

test('cálculos: venta neta por posición, pendiente, cumplimiento, variación, N/A y calificación', () => {
  const l = { ventaBruta: 1000, generico: 100, populares: 50, suministro: 0, notaCredito: 50, netaEtica: 800, netaVendedor: 950 };
  assert.equal(netaSegun(l, 'vendedor'), 950); assert.equal(netaSegun(l, 'etica'), 800);
  assert.deepEqual([modoDe('Vendedor'), modoDe('Visitador'), modoDe('Promotora'), modoDe('PVC')], ['vendedor', 'etica', 'etica', 'etica']);
  const i = indicadores({ neta: 800, meta: 1000, anterior: 640 });
  assert.deepEqual([i.pendiente, i.cumplimiento, i.calificacion, i.variacion, i.variacionPct, i.tendencia], [200, 80, 'C', 160, 25, 'sube']);
  assert.equal(indicadores({ neta: 500, meta: 1000, anterior: 0 }).variacionPct, null, 'anterior en cero: N/A');
  assert.equal(indicadores({ neta: 500, meta: 1000, anterior: -131170.68 }).variacionPct, null, 'anterior negativa: N/A');
  assert.equal(indicadores({ neta: 1200, meta: 1000 }).pendiente, -200, 'superó la meta');
  assert.equal(indicadores({ neta: 10, meta: null }).cumplimiento, null);
  assert.deepEqual([100, 99.99, 90, 80, 79.99, 60, 59.99, -8.56].map(calificacion), ['A', 'B', 'B', 'C', 'D', 'D', 'I', 'I']);
  assert.equal(mesAnterior('2026-01'), '2025-12'); assert.equal(mesAnterior('2026-11'), '2026-10');
});

test('reparto de la meta general: proporcional al objetivo del archivo y cuadra exacto', () => {
  // Objetivos del reporte (T1..T19) y la meta oficial de noviembre
  const obj = [700000, 250000, 700000, 500000, 400000, 300000, 350000, 300000, 70000, 75000, 275000, 150000, 250000, 100000, 1000000, 100000, 100000, 1204000, 250000];
  const r = repartir(5940000, obj);
  assert.equal(r.reduce((s, x) => s + x, 0), 5940000);
  assert.ok(r.every((x) => x % 100 === 0)); assert.equal(r[17], 1011000); assert.equal(r[0], 587800);
  assert.deepEqual(repartir(1000, [0, 0]), [0, 0]);
  assert.equal(repartir(1000.5, [1, 1]).reduce((s, x) => s + x, 0), 1000.5, 'los céntimos van al último');
  const c = resumenComparacion([{ neta: 120, anterior: 100, variacion: 20 }, { neta: 80, anterior: 100, variacion: -20 }, { neta: 50, anterior: 50, variacion: 0 }, { neta: 9, anterior: null, variacion: null }]);
  assert.deepEqual([c.suben, c.bajan, c.iguales, c.variacion, c.variacionPct], [1, 1, 1, 0, 0]);
});

test('API: metas y resultados; cada uno ve solo sus territorios y la venta de su posición', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-02T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const tok = {}; const ids = {};
    for (const [k, props] of Object.entries({ adm: { role: 'administrador' }, sup: { role: 'supervisor' }, dep: { role: 'dependiente' },
      ven: { role: 'representante', position: 'Vendedor' }, vis: { role: 'representante', position: 'Visitador' }, pro: { role: 'representante', position: 'Promotora' }, otro: { role: 'representante', position: 'Vendedor' } })) {
      ids[k] = (await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), ...props })).id;
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    await call('POST', '/api/desempeno/territorios/iniciar', null, tok.adm);
    const T = Object.fromEntries((await call('GET', '/api/desempeno/territorios', null, tok.adm)).body.items.map((t) => [t.codigo, t]));
    for (const k of ['ven', 'vis', 'pro']) await call('POST', `/api/desempeno/territorios/${T.T1.id}/equipo`, { representanteId: ids[k], desde: '2026-10-01' }, tok.adm);
    await call('POST', `/api/desempeno/territorios/${T.T2.id}/equipo`, { representanteId: ids.otro, desde: '2026-10-01' }, tok.adm);
    // Reportes publicados de ejemplo: octubre y noviembre
    const pub = async (periodo, lineas) => {
      const r = await data.insert('reportesVentas', { periodo, version: 1, estado: 'publicado', archivoNombre: 'ejemplo.xls', archivoTipo: 'application/vnd.ms-excel', archivoClave: 'x', archivoHash: periodo, archivoTam: 1, resumen: {}, cargadoPor: ids.adm, publicadoPor: ids.adm, publicadoAt: '2026-12-01T12:00:00Z' });
      for (const [c, bruta, gen, nc] of lineas) await data.insert('reportesVentasLineas', { reporteId: r.id, territorioId: T[c].id, codigo: c, nombreArchivo: c, ventaBruta: bruta, generico: gen, populares: 0, suministro: 0, notaCredito: nc, netaEtica: bruta - gen - nc, netaVendedor: bruta - nc, objetivoArchivo: c === 'T1' ? 3000 : 1000, calificacionArchivo: null });
    };
    await pub('2026-10', [['T1', 1000, 0, 0], ['T2', 500, 0, 0]]);
    await pub('2026-11', [['T1', 1500, 200, 100], ['T2', 400, 0, 0]]);

    // Metas: la general y por territorio; deben cuadrar; solo administración y gerencia
    const vm = (await call('GET', '/api/desempeno/metas?periodo=2026-11', null, tok.sup)).body;
    assert.equal(vm.general, 5940000, 'meta oficial de noviembre'); assert.equal(vm.puedeEditar, false);
    assert.equal((await call('GET', '/api/desempeno/metas?periodo=2026-11', null, tok.ven)).status, 403);
    const metas = vm.items.map((x) => ({ territorioId: x.territorioId, metaBase: x.codigo === 'T1' ? 2000 : x.codigo === 'T2' ? 1000 : 0 }));
    assert.equal((await call('POST', '/api/desempeno/metas', { periodo: '2026-11', general: 3000, metas, motivo: 'Ejemplo' }, tok.sup)).status, 403);
    const desc = await call('POST', '/api/desempeno/metas', { periodo: '2026-11', general: 5940000, metas, motivo: 'Ejemplo' }, tok.adm);
    assert.equal(desc.status, 422); assert.match(desc.body.fields.metas, /deben ser iguales/);
    assert.equal((await call('POST', '/api/desempeno/metas', { periodo: '2026-11', general: 3000, metas }, tok.adm)).status, 422, 'el motivo es obligatorio');
    metas[0].reajuste = 500; // reajuste: se suma a T1, no entra en el cuadre
    const ok = await call('POST', '/api/desempeno/metas', { periodo: '2026-11', general: 3000, metas, motivo: 'Meta de ejemplo' }, tok.adm);
    assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.cuadra, true); assert.equal(ok.body.items.find((x) => x.codigo === 'T1').meta, 2500);

    // Vendedor: T1 con bruta − NC = 1400 contra meta 2500
    const rv = (await call('GET', '/api/desempeno/resultados?periodo=2026-11', null, tok.ven)).body;
    assert.deepEqual(rv.territorios.map((t) => t.codigo), ['T1'], 'solo su territorio');
    assert.equal(rv.modo, 'vendedor');
    const t1 = rv.territorios[0];
    assert.deepEqual([t1.neta, t1.meta, t1.pendiente, t1.cumplimiento, t1.calificacion, t1.anterior, t1.variacion, t1.variacionPct], [1400, 2500, 1100, 56, 'I', 1000, 400, 40]);
    assert.equal(t1.netaEtica, undefined, 'no recibe la neta de otra posición');
    // Visitador del mismo territorio: solo éticos (1500 − 200 − 100 = 1200), misma meta; pedir modo=vendedor no cambia nada
    const rvis = (await call('GET', '/api/desempeno/resultados?periodo=2026-11&modo=vendedor', null, tok.vis)).body;
    assert.deepEqual([rvis.modo, rvis.territorios[0].neta, rvis.territorios[0].meta], ['etica', 1200, 2500]);
    // Promotora: igual que el visitador, más sus recetas aprobadas del mes
    await data.insert('recetas', { promotoraId: ids.pro, cargadoPor: ids.pro, fecha: '2026-11-10', estado: 'aprobada', establecimientoId: 'e1', items: [{ medicamentoId: 'm', unidades: 1 }] });
    await data.insert('recetas', { promotoraId: ids.pro, cargadoPor: ids.pro, fecha: '2026-11-11', estado: 'pendiente', items: [] });
    const rpro = (await call('GET', '/api/desempeno/resultados?periodo=2026-11', null, tok.pro)).body;
    assert.deepEqual([rpro.territorios[0].neta, rpro.recetasAprobadas], [1200, 1]);
    // Otro vendedor no ve T1 ni manipulando el período o el modo
    const ro = (await call('GET', '/api/desempeno/resultados?periodo=2026-11&anterior=2026-10&modo=etica', null, tok.otro)).body;
    assert.deepEqual(ro.territorios.map((t) => t.codigo), ['T2']);
    assert.equal(ro.consolidado.neta, 400, 'el consolidado solo suma lo suyo');
    assert.equal(JSON.stringify(ro).includes(T.T1.id), false, 'nada de T1 en la respuesta');
    assert.deepEqual(ro.evolucion.map((e) => [e.periodo, e.neta]), [['2026-10', 500], ['2026-11', 400]]);
    assert.equal(ro.comparacion.bajan, 1);
    assert.equal((await call('GET', '/api/desempeno/resultados', null, tok.dep)).status, 403);

    // Gestión: todos los territorios, en los dos modos
    const rg = (await call('GET', '/api/desempeno/resultados?periodo=2026-11&modo=vendedor', null, tok.sup)).body;
    assert.equal(rg.territorios.length, 19); assert.equal(rg.consolidado.neta, 1800);
    assert.equal(rg.territorios[0].netaEtica, 1200, 'la gestión ve las dos netas');
    const rge = (await call('GET', '/api/desempeno/resultados?periodo=2026-11', null, tok.adm)).body;
    assert.deepEqual([rge.modo, rge.consolidado.neta, rge.consolidado.meta], ['etica', 1600, 3500]);
    assert.deepEqual([rge.comparacion.suben, rge.comparacion.bajan, rge.comparacion.iguales], [1, 1, 17]);
    const aud = await store.listAudit({ actions: ['metas_desempeno_guardadas'] });
    assert.equal(aud.length, 1); assert.equal(aud[0].after.motivo, 'Meta de ejemplo');
  } finally { server.close(); }
});
