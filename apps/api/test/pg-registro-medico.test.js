import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { PgData } from '../src/data.js';
import { PostgresStore } from '../src/store.js';
import { MemoryFiles } from '../src/files.js';

const URL = process.env.TEST_DATABASE_URL;
// En Postgres (no en memoria): las reglas de la base también se prueban. Así se encontró el "Error interno" del 28/12/2026.
test('registro de médico con un lugar nuevo en Postgres: crea cuenta, ficha y lugar sin error interno', { skip: !URL && 'sin TEST_DATABASE_URL' }, async () => {
  const store = await PostgresStore.connect(URL); const data = new PgData(store.pool);
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  try {
    const n = Date.now() % 1e6;
    const lugar = await call('POST', '/api/publico/establecimientos', { nombre: `Consultorio Ejemplo ${n}`, tipo: 'consultorio', provincia: 'Santo Domingo', municipio: 'Santo Domingo Este' });
    assert.ok([200, 201].includes(lugar.status), JSON.stringify(lugar.body)); assert.equal(lugar.body.nuevo, true);
    const email = `medpg${n}@ejemplo.do`;
    const r = await call('POST', '/api/auth/register', { fullName: `Medica Ejemplo Pg ${n}`, email, emailConfirm: email, password: 'ClaveEjemplo2026', role: 'medico', sexo: 'F', aporteTipo: 'rango', especialidad: 'Medicina general',
      lugares: [{ nombre: `Clinica Ejemplo ${n}`, tipo: 'clinica', provincia: 'Santo Domingo', municipio: 'Santo Domingo Este' }], acceptsPrivacy: true, acceptsTerms: true, phone: '8095550101' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const ficha = (await data.list('medicos')).find((m) => m.usuarioId === r.body.user.id);
    assert.ok(ficha, 'tiene su ficha'); assert.equal(ficha.lugares.length, 1);
    const est = await data.get('establecimientos', ficha.lugares[0].establecimientoId);
    assert.equal(est.fuente, 'registro'); assert.equal(est.estado, 'pendiente');
  } finally { server.close(); await store.pool.end(); }
});
