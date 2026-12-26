import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { prescripcionesMedico } from '../src/closeup.js';

const CATS = [{ id: 'C1', etiqueta: 'Analgésicos' }, { id: 'C2', etiqueta: 'C2' }];
const nombres = new Map([['a', 'Medicamento A Ejemplo'], ['b', 'Medicamento B Ejemplo'], ['c', 'Medicamento C Ejemplo'], ['d', 'Medicamento D Ejemplo']]);

test('prescripciones del médico: Close Up manda, el último cierre es respaldo, sin montos', () => {
  const participaciones = [
    { id: 'p1', tipo: 'anual', medicamentos: [{ medicamentoId: 'a', categoria: 'C1' }, { medicamentoId: 'b', categoria: 'C2' }] },
    { id: 'p2', tipo: 'mensual', medicamentos: [{ medicamentoId: 'a', categoria: 'C1' }, { medicamentoId: 'c', categoria: 'C2' }] },
    { id: 'p3', tipo: 'rango', estadoManual: 'cerrado', medicamentos: [{ medicamentoId: 'd', categoria: 'C1' }] },
  ];
  const periodos = [
    { participacionId: 'p2', mes: '2026-10', resultado: { meds: [{ medicamentoId: 'c', categoria: 'C2', pct: 30, monto: 999 }] } },
    { participacionId: 'p2', mes: '2026-11', resultado: { meds: [{ medicamentoId: 'c', categoria: 'C2', pct: 45.555 }] } },
    { participacionId: 'p3', mes: '2026-11', resultado: { meds: [{ medicamentoId: 'd', pct: 80 }] } },
  ];
  const reportes = [
    { mes: '2026-12', items: [{ medicamentoId: 'a', categoria: 'C1', pct: 10 }] }, // guardado, no enviado: no cuenta
    { mes: '2026-11', enviadoAt: '2026-11-18T12:00:00Z', items: [{ medicamentoId: 'a', categoria: 'C1', pct: 62.5 }, { medicamentoId: 'b', categoria: 'C2', pct: 0 }] },
    { mes: '2026-10', enviadoAt: '2026-10-18T12:00:00Z', items: [{ medicamentoId: 'a', categoria: 'C1', pct: 99 }] },
  ];
  const r = prescripcionesMedico({ participaciones, periodos, reportes, nombres, categorias: CATS });
  assert.equal(r.mesCloseUp, '2026-11');
  assert.deepEqual(r.items.map((x) => [x.medicamento, x.categoria, x.pct, x.fuente, x.mes]), [
    ['Medicamento A Ejemplo', 'C1', 62.5, 'closeup', '2026-11'],
    ['Medicamento C Ejemplo', 'C2', 45.56, 'cierre', '2026-11'],
    ['Medicamento B Ejemplo', 'C2', 0, 'closeup', '2026-11'],
  ]);
  assert.deepEqual(r.items[0].tipos, ['anual', 'mensual']);
  assert.equal(r.items[0].categoriaEtiqueta, 'Analgésicos');
  assert.equal(r.items[1].categoriaEtiqueta, null, 'la etiqueta igual al id no se repite');
  assert.ok(!JSON.stringify(r).includes('monto'), 'nunca lleva montos');
  assert.ok(!r.items.some((x) => x.medicamentoId === 'd'), 'un aporte cerrado no se muestra');
});

test('prescripciones del médico: sin datos, cada medicamento queda sin % y no se inventa nada', () => {
  const r = prescripcionesMedico({ participaciones: [{ id: 'p1', tipo: 'rango', medicamentos: [{ medicamentoId: 'a', categoria: 'C1' }] }], periodos: [{ participacionId: 'p1', mes: '2026-11', resultado: { meds: [{ medicamentoId: 'a', recetas: 4 }] } }], nombres, categorias: CATS });
  assert.equal(r.mesCloseUp, null);
  assert.deepEqual(r.items.map((x) => [x.medicamento, x.categoria, x.pct, x.fuente]), [['Medicamento A Ejemplo', 'C1', null, null]]);
});

test('GET /api/medico/prescripciones: solo el médico, con sus datos', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const sup = await mk('sup', 'supervisor'); const medU = await mk('med', 'medico'); const otroU = await mk('otro', 'medico');
    await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: { categorias: CATS } });
    const a = await data.insert('medicamentos', { nombre: 'Medicamento A Ejemplo', activo: true, estado: 'activo' });
    const m = await data.insert('medicos', { nombre: 'Ana Ejemplo Pérez', usuarioId: medU.u.id, estado: 'validado' });
    await data.insert('medicos', { nombre: 'Otro Ejemplo', usuarioId: otroU.u.id, estado: 'validado' });
    await data.insert('aporteParticipaciones', { medicoId: m.id, tipo: 'anual', medicamentos: [{ medicamentoId: a.id, categoria: 'C1' }] });
    await data.insert('closeupReportes', { medicoId: m.id, mes: '2026-11', items: [{ medicamentoId: a.id, medicamento: 'Medicamento A Ejemplo', categoria: 'C1', pct: 40 }], enviadoAt: '2026-11-18T12:00:00Z', envios: 1 });

    assert.equal((await call('GET', '/api/medico/prescripciones', null, sup.t)).status, 403);
    const r = await call('GET', '/api/medico/prescripciones', null, medU.t);
    assert.equal(r.status, 200);
    assert.equal(r.body.mesCloseUp, '2026-11');
    assert.deepEqual(r.body.items.map((x) => [x.medicamento, x.categoria, x.pct]), [['Medicamento A Ejemplo', 'C1', 40]]);
    const o = await call('GET', '/api/medico/prescripciones', null, otroU.t);
    assert.deepEqual(o.body.items, [], 'otro médico no ve datos ajenos');
  } finally { server.close(); }
});
