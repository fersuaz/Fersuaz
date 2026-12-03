import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { normalizar } from '../src/buscador.js';

test('buscador: normaliza tildes, mayúsculas y espacios', () => {
  assert.equal(normalizar('  Clínica   SANTÓ  '), 'clinica santo');
});

test('buscador general: cada rol busca solo en lo que puede ver', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const tipos = (r) => r.body.grupos.map((g) => g.tipo);
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo Moca', provincia: 'Espaillat', municipio: 'Moca', estado: 'validada' });
    await data.insert('medicamentos', { nombre: 'Acetafer Ejemplo', presentacion: '750 mg', precio: 39, activo: true, estado: 'activo' });
    await data.insert('medicos', { nombre: 'Médico Ejemplo Moca', especialidad: 'Pediatría', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado' });
    const mk = async (k, role, extra = {}) => { await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token; };
    const adm = await mk('adm', 'administrador'); const rep = await mk('rep', 'representante', { position: 'Visitador' });
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id }); const med = await mk('med', 'medico');

    assert.equal((await call('GET', '/api/buscar?q=moca')).status, 401, 'pide sesión');
    assert.deepEqual((await call('GET', '/api/buscar?q=m', null, adm)).body.grupos, [], 'menos de 2 letras no busca');

    const a = await call('GET', '/api/buscar?q=moca', null, adm);
    assert.ok(['Farmacias', 'Médicos'].every((x) => tipos(a).includes(x)), tipos(a).join());
    const fm = a.body.grupos.find((g) => g.tipo === 'Farmacias').items[0];
    assert.deepEqual([fm.titulo, fm.ruta, fm.params.ver, fm.params.buscar], ['Farmacia Ejemplo Moca', 'catalogo', 'farmacias', 'Farmacia Ejemplo Moca']);
    assert.ok(tipos(await call('GET', '/api/buscar?q=REP%20ejemplo', null, adm)).includes('Representantes'), 'sin importar mayúsculas');
    assert.ok(tipos(await call('GET', '/api/buscar?q=pediatria', null, adm)).includes('Médicos'), 'sin importar tildes');

    // Representante (Visitador): sin médicos, farmacias ni representantes; sí medicamentos.
    const r = await call('GET', '/api/buscar?q=ejemplo', null, rep);
    assert.ok(!['Médicos', 'Farmacias', 'Representantes', 'Aportes a médicos'].some((x) => tipos(r).includes(x)), tipos(r).join());
    assert.ok(tipos(r).includes('Medicamentos'));
    // Dependiente y médico: nada de catálogo, médicos ni personas.
    const d = await call('GET', '/api/buscar?q=ejemplo', null, dep);
    assert.ok(!['Médicos', 'Farmacias', 'Representantes', 'Medicamentos'].some((x) => tipos(d).includes(x)), tipos(d).join());
    assert.deepEqual((await call('GET', '/api/buscar?q=ejemplo', null, med)).body.grupos, [], 'el médico busca solo sus pantallas');
  } finally { server.close(); }
});
