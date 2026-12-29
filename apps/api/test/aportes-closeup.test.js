// El % de prescripción del aporte sale del Close Up del médico; el ajuste manual manda (29/12/2026). Datos de ejemplo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('aporte anual y mensual: usan el % de Close Up del mes', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2027-01-10T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    const t = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const med = await data.insert('medicos', { nombre: 'Dra. Ejemplo', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual' });
    const tab = await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 600, activo: true });
    await call('POST', '/api/aportes/config/anual', { metaMeses: 12, categorias: [{ etiqueta: 'Principal', modo: 'fijo', monto: 40000, mesesMinimos: 1 }] }, t);
    await call('POST', '/api/aportes/participaciones', { tipo: 'anual', medicoId: med.id, fechaAceptacion: '2026-11-15', fechaInicio: '2026-12-01', medicamentos: [{ medicamentoId: tab.id, categoria: 'C1' }] }, t);
    // Sin Close Up ni recetas: 0 %.
    let v = (await call('POST', '/api/aportes/anual/previsualizar', { mes: '2026-12' }, t)).body;
    assert.equal(v.items[0].resultado.meds[0].pct, 0);
    // Con Close Up del mes: 50 %.
    await data.insert('closeupReportes', { medicoId: med.id, mes: '2026-12', items: [{ categoria: 'C1', medicamentoId: tab.id, medicamento: 'Tableta Ejemplo', pct: 50 }] });
    v = (await call('POST', '/api/aportes/anual/previsualizar', { mes: '2026-12' }, t)).body;
    assert.equal(v.items[0].resultado.meds[0].pct, 50, 'sale de Close Up');
    assert.ok(v.items[0].generado > 0);
  } finally { server.close(); }
});
