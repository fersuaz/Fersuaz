import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { createApp } from '../src/server.js';
import { hashPassword } from '../src/security.js';
import { valoresDelMes, metaEfectiva, metaVisitas, lugaresCubiertos, METRICAS_POSICION, recetasActivas, metricasDe } from '../src/metas.js';

test('valores del mes: solo visitas hechas; recetas, promedio, volumen y pacientes', () => {
  const jornadas = [
    { estado: 'realizada', paradas: [{ refTipo: 'farmacia', hecha: true }, { refTipo: 'farmacia', hecha: false }, { refTipo: 'establecimiento', hecha: true }] },
    { estado: 'cancelada', paradas: [{ refTipo: 'farmacia', hecha: true }] },
  ];
  const recetas = [{ pacienteId: 'p1', items: [{ medicamentoId: 'm1', unidades: 2 }, { medicamentoId: 'm2', unidades: 1 }] }, { pacienteId: 'p1', items: [{ medicamentoId: 'm1', unidades: 1 }] }];
  const v = valoresDelMes({ jornadas, recetas, precios: new Map([['m1', 250], ['m2', 99.5]]) });
  assert.deepEqual(v, { visitasFarmacias: 1, visitasCentros: 1, visitasMedicos: 0, recetas: 2, medicamentosPorReceta: 1.5, volumen: 849.5, pacientes: 1 });
  const cfg = { porPosicion: { Visitador: { visitasFarmacias: 60, visitasCentros: 20 } }, porRep: { r1: { visitasCentros: 30 } } };
  assert.deepEqual(metaEfectiva(cfg, { id: 'r1', position: 'Visitador' }), { visitasFarmacias: { meta: 60, fuente: 'posicion' }, visitasCentros: { meta: 30, fuente: 'representante' }, visitasMedicos: { meta: null, fuente: null } });
  assert.deepEqual(metaEfectiva(cfg, { id: 'r2', position: 'Vendedor' }), { visitasFarmacias: { meta: null, fuente: null } });
});

test('metas de visitas: veces por lugar × lugares de la zona; PVC mide farmacias y centros', () => {
  assert.equal(metaVisitas(2, 100), 200, '2 veces × 100 farmacias = 200 visitas');
  assert.equal(metaVisitas(null, 100), null); assert.equal(metaVisitas(2, 0), 0);
  const paradas = [{ refTipo: 'farmacia', refId: 'a', hecha: true }, { refTipo: 'farmacia', refId: 'a', hecha: true }, { refTipo: 'farmacia', refId: 'b', hecha: true }, { refTipo: 'farmacia', refId: 'c', hecha: false }];
  assert.equal(lugaresCubiertos(paradas, 'farmacia', 2), 1); assert.equal(lugaresCubiertos(paradas, 'farmacia', 1), 2);
  assert.deepEqual(METRICAS_POSICION.PVC, ['visitasFarmacias', 'visitasCentros', 'visitasMedicos']);
});

test('metas: la gerencia fija por posición y por representante; las visitas cuentan al marcarlas', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const tok = {}; const ids = {};
    for (const [k, props] of Object.entries({ ger: { role: 'gerencia' }, vis: { role: 'representante', position: 'Visitador' }, vis2: { role: 'representante', position: 'Visitador' }, pro: { role: 'representante', position: 'Promotora' } })) {
      ids[k] = (await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), ...props })).id;
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    assert.equal((await call('POST', '/api/metas/posicion', { posicion: 'Visitador', valores: { visitasFarmacias: 60 } }, tok.vis)).status, 403);
    assert.equal((await call('POST', '/api/metas/posicion', { posicion: 'Visitador', valores: { visitasFarmacias: 6.5 } }, tok.ger)).status, 422, 'visitas enteras');
    await call('POST', '/api/metas/posicion', { posicion: 'Visitador', valores: { visitasFarmacias: 2, visitasCentros: 1 } }, tok.ger);
    // Zona del visitador: 3 farmacias y 1 centro
    await data.insert('zonas', { representanteId: ids.vis, provincias: ['Espaillat'], municipios: {} });
    for (const n of [1, 2, 3]) await data.insert('farmacias', { nombre: `Farmacia Ejemplo ${n}`, provincia: 'Espaillat', municipio: 'Moca', estado: 'validada' });
    await data.insert('establecimientos', { nombre: 'Hospital Ejemplo', tipo: 'hospital', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado' });
    await data.insert('farmacias', { nombre: 'Farmacia Ejemplo Fuera', provincia: 'Santiago', municipio: 'Tamboril', estado: 'validada' });
    await call('POST', '/api/metas/posicion', { posicion: 'Promotora', valores: { recetas: 100, medicamentosPorReceta: 2.5, volumen: '150,000', pacientes: 80 } }, tok.ger);
    await call('POST', `/api/metas/representante/${ids.vis2}`, { valores: { visitasCentros: 30 } }, tok.ger);
    const cfg = (await call('GET', '/api/metas', null, tok.ger)).body.item;
    assert.equal(cfg.porPosicion.Promotora.volumen, 150000); assert.deepEqual(cfg.porRep[ids.vis2], { visitasCentros: 30 });

    // Jornada del visitador con 3 lugares: marca 2 como hechos
    const j = await data.insert('jornadas', { representanteId: ids.vis, fecha: '2026-11-18', paradas: [{ refTipo: 'farmacia', refId: 'f1', lugar: 'Farmacia Ejemplo' }, { refTipo: 'farmacia', refId: 'f2', lugar: 'Farmacia Ejemplo 2' }, { refTipo: 'establecimiento', refId: 'e1', lugar: 'Hospital Ejemplo' }], kmEstimados: 10, kmFuente: 'manual', conAlimentacion: true, peajes: 0, estacionamiento: 0, otros: 0, estado: 'planificada' });
    const fut = await data.insert('jornadas', { representanteId: ids.vis, fecha: '2026-11-25', paradas: [{ refTipo: 'farmacia', refId: 'f3', lugar: 'X' }], kmEstimados: 10, kmFuente: 'manual', conAlimentacion: true, peajes: 0, estacionamiento: 0, otros: 0, estado: 'planificada' });
    assert.equal((await call('POST', `/api/viaticos/jornadas/${j.id}/visita`, { hechas: [0] }, tok.ger)).status, 403, 'solo el representante');
    assert.equal((await call('POST', `/api/viaticos/jornadas/${fut.id}/visita`, { hechas: [0] }, tok.vis)).status, 409, 'no en el futuro');
    assert.equal((await call('POST', `/api/viaticos/jornadas/${j.id}/visita`, { hechas: [7] }, tok.vis)).status, 422);
    const mk = await call('POST', `/api/viaticos/jornadas/${j.id}/visita`, { hechas: [0, 2] }, tok.vis);
    assert.deepEqual(mk.body.item.paradas.map((p) => p.hecha), [true, false, true]);

    // Recetas de la promotora
    await data.insert('medicamentos', { nombre: 'Jarabe Ejemplo', precio: 200, activo: true });
    const med = (await data.list('medicamentos'))[0];
    for (const [pac, n] of [['p1', 2], ['p2', 1]]) await data.insert('recetas', { promotoraId: ids.pro, medicoId: 'm', establecimientoId: 'e1', fecha: '2026-11-10', provincia: 'Espaillat', municipio: 'Moca', items: Array.from({ length: n }, () => ({ medicamentoId: med.id, unidades: 5 })), pacienteId: pac });

    const av = (await call('GET', '/api/metas/avance?mes=2026-11', null, tok.ger)).body;
    assert.equal(av.items.length, 3);
    const vis = av.items.find((x) => x.representante.id === ids.vis);
    assert.deepEqual(vis.metricas.map((m) => [m.clave, m.valor, m.vecesPorLugar, m.lugares, m.meta, m.porcentaje, m.cubiertos]), [['visitasFarmacias', 1, 2, 3, 6, 17, 0], ['visitasCentros', 1, 1, 1, 1, 100, 1], ['visitasMedicos', 0, null, 0, null, null, 0]]);
    assert.equal(av.items.find((x) => x.representante.id === ids.vis2).metricas[1].fuente, 'representante');
    const pro = av.items.find((x) => x.representante.id === ids.pro);
    assert.deepEqual(pro.metricas.map((m) => m.valor), [2, 1.5, 3000, 2]);
    const mio = (await call('GET', '/api/metas/avance?mes=2026-11', null, tok.vis)).body;
    assert.equal(mio.items.length, 1, 'el representante ve solo lo suyo'); assert.equal(mio.dias.transcurridos, 20);
    await call('POST', `/api/metas/representante/${ids.vis2}`, { quitar: true }, tok.ger);
    assert.equal((await call('GET', '/api/metas', null, tok.ger)).body.item.porRep[ids.vis2], undefined);
  } finally { server.close(); }
});

test('metas de recetas: siempre en promotoras; en visitador, vendedor y PVC apagadas hasta que se activan', () => {
  const vis = { id: 'v1', position: 'Visitador' }; const ven = { id: 'v2', position: 'Vendedor' }; const pro = { id: 'p1', position: 'Promotora' };
  assert.equal(recetasActivas({}, vis), false, 'apagadas por defecto');
  assert.equal(recetasActivas({}, pro), true);
  const cfg = { recetas: { porPosicion: { Visitador: true }, porRep: { v1: false, v2: true } }, porPosicion: { Visitador: { visitasFarmacias: 2, recetas: 40 } } };
  assert.equal(recetasActivas(cfg, vis), false, 'el representante manda sobre su posición');
  assert.equal(recetasActivas(cfg, { id: 'v3', position: 'Visitador' }), true, 'sigue a su posición');
  assert.equal(recetasActivas(cfg, ven), true);
  assert.deepEqual(metricasDe(cfg, vis), ['visitasFarmacias', 'visitasCentros', 'visitasMedicos']);
  assert.deepEqual(metaEfectiva(cfg, { id: 'v3', position: 'Visitador' }).recetas, { meta: 40, fuente: 'posicion' });
  assert.equal(metaEfectiva(cfg, vis).recetas, undefined);
});

test('API: activar metas de recetas por posición, aplicar a todos y por representante; cuentan solo las aprobadas', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const tok = {}; const ids = {};
    for (const [k, props] of Object.entries({ ger: { role: 'gerencia' }, sup: { role: 'supervisor' }, vis: { role: 'representante', position: 'Visitador' }, vis2: { role: 'representante', position: 'Visitador' }, pro: { role: 'representante', position: 'Promotora' } })) {
      ids[k] = (await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), ...props })).id;
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    const recetasDe = async (k) => (await call('GET', '/api/metas/avance?mes=2026-11', null, tok[k])).body.items[0].metricas.find((m) => m.clave === 'recetas');
    assert.equal(await recetasDe('vis'), undefined, 'apagadas por defecto');
    assert.equal((await call('POST', '/api/metas/recetas', { posicion: 'Visitador', activo: true }, tok.sup)).status, 403);
    assert.equal((await call('POST', '/api/metas/recetas', { posicion: 'Promotora', activo: false }, tok.ger)).status, 422, 'las promotoras siempre');
    assert.equal((await call('POST', '/api/metas/posicion', { posicion: 'Visitador', valores: { recetas: 30 } }, tok.ger)).status, 200);
    await call('POST', '/api/metas/recetas', { representanteId: ids.vis2, activo: false }, tok.ger);
    await call('POST', '/api/metas/recetas', { posicion: 'Visitador', activo: true }, tok.ger);
    await data.insert('recetas', { promotoraId: ids.vis, cargadoPor: ids.vis, fecha: '2026-11-10', estado: 'aprobada', establecimientoId: 'e1', items: [{ medicamentoId: 'm', unidades: 1 }] });
    await data.insert('recetas', { promotoraId: ids.vis, cargadoPor: ids.vis, fecha: '2026-11-11', estado: 'pendiente', items: [{ medicamentoId: 'm', unidades: 1 }] });
    const r = await recetasDe('vis');
    assert.deepEqual([r.meta, r.valor, r.porcentaje], [30, 1, 3], 'solo la aprobada cuenta');
    assert.equal(await recetasDe('vis2'), undefined, 'apagada para él aunque su posición la tenga');
    const cfg = (await call('GET', '/api/metas', null, tok.ger)).body.item;
    assert.deepEqual([cfg.recetasActivas[ids.vis], cfg.recetasActivas[ids.vis2], cfg.recetasActivas[ids.pro]], [true, false, true]);
    // Aplicar a todos: quita el ajuste de vis2
    await call('POST', '/api/metas/recetas', { posicion: 'Visitador', activo: true, aplicarATodos: true }, tok.ger);
    assert.equal((await recetasDe('vis2')).meta, 30);
    assert.ok((await recetasDe('pro')), 'la promotora sigue con su meta de recetas');
  } finally { server.close(); }
});
