import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('aporte anual: cada mes trae sus medicamentos con categoría y %; el apoyo en categoría sin monto no cuenta como logrado', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const cfg = await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: { metaMeses: 12, isrPct: 10, categorias: [{ id: 'C1', etiqueta: 'C1', monto: 40000, mesesMinimos: 3 }, { id: 'C5', etiqueta: 'C5', monto: 0, mesesMinimos: 3 }] } });
    const med = await data.insert('medicos', { nombre: 'Ejemplo Danna', especialidad: 'Ginecología', provincia: 'La Vega', municipio: 'La Vega', estado: 'validado' });
    const p = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'anual', fechaAceptacion: '2026-08-01', fechaInicio: '2026-08-01', medicamentos: [] });
    const per = (mes, meds, logrado) => data.insert('aportePeriodos', { participacionId: p.id, tipo: 'anual', mes, configId: cfg.id, entrada: {}, resultado: { meds }, generado: meds.reduce((s, m) => s + m.monto, 0), pagable: 0, diferido: 0, logrado, ciclo: 1, fuente: 'cierre' });
    await per('2026-08', [{ medicamentoId: 'm1', medicamento: 'Tio dex', categoria: 'C1', pct: 100, monto: 40000 }], true);
    await per('2026-09', [{ medicamentoId: 'm1', medicamento: 'Tio dex', categoria: 'C1', pct: 0, monto: 0 }, { medicamentoId: 'm2', medicamento: 'Jarabe Ejemplo', categoria: 'C5', pct: 35, monto: 0 }], false);
    const d = (await call('GET', `/api/aportes/participaciones/${p.id}`, null, tg)).body.item;
    const [ago, sep] = d.cicloActual.meses;
    assert.equal(ago.logrado, true); assert.equal(ago.meds[0].monto, 40000);
    assert.equal(sep.logrado, false, 'apoyo en categoría sin monto: el mes no cuenta');
    assert.deepEqual(sep.meds.map((m) => [m.medicamento, m.categoria, m.pct, m.motivo]), [['Jarabe Ejemplo', 'C5', 35, 'sin_monto']], 'se muestra el medicamento que apoya, su categoría y su %');
    assert.equal(d.cicloActual.logrados, 1);
  } finally { server.close(); }
});
