// Filtro con IA: una foto que claramente no es receta se declina sola; si hay duda, queda en revisión. Datos de ejemplo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { createLectorIA } from '../src/lector-ia.js';

const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `f-${n}.jpg`, base64: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`ejemplo-${n}`)]).toString('base64') });

test('recetas: la IA declina sola lo que no es receta (confianza alta) y deja lo dudoso en revisión', async () => {
  const respuestas = { 'f-1.jpg': { esReceta: false, confianza: 'alta', que: 'persona' }, 'f-2.jpg': { esReceta: false, confianza: 'media', que: 'papel borroso' }, 'f-3.jpg': { esReceta: true, confianza: 'alta', que: 'receta' } };
  const vistos = [];
  const lectorReceta = { activo: true, esRecetaMedica: async ({ base64 }) => { const n = Buffer.from(base64, 'base64').toString().slice(-1); vistos.push(n); return respuestas[`f-${n}.jpg`]; } };
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), lectorReceta })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const u = await store.createUser({ fullName: 'Dr. Ejemplo', email: 'm@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'medico' });
    await data.insert('medicos', { nombre: 'Ejemplo', estado: 'validado', usuarioId: u.id, provincia: 'Santo Domingo', municipio: 'Santo Domingo Este', lugares: [] });
    const t = (await call('POST', '/api/auth/login', { email: 'm@x.do', password: 'clave123456' })).body.token;
    const ids = [];
    for (const n of [1, 2, 3]) { const r = await call('POST', '/api/recetas', { adjunto: jpg(n) }, t); assert.equal(r.status, 201, JSON.stringify(r.body)); ids.push(r.body.receta.id); }
    await new Promise((ok) => setTimeout(ok, 150));
    assert.deepEqual(vistos.sort(), ['1', '2', '3']);
    const est = await Promise.all(ids.map((id) => data.get('recetas', id)));
    assert.equal(est[0].estado, 'rechazada'); assert.match(est[0].motivo, /no es una receta \(se ve: persona\)/); assert.equal(est[0].nota, 'Revisión automática');
    assert.equal(est[1].estado, 'pendiente', 'con duda no se declina');
    assert.equal(est[2].estado, 'pendiente');
  } finally { server.close(); }
});

test('lector IA: esRecetaMedica pide la herramienta clasificar_foto y lee la respuesta', async () => {
  let cuerpo = null;
  const fetchImpl = async (_u, o) => { cuerpo = JSON.parse(o.body); return new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'clasificar_foto', input: { esReceta: false, confianza: 'alta', que: 'selfie' } }] })); };
  const l = createLectorIA({ apiKey: 'clave-ejemplo', fetchImpl, modelo: 'claude-haiku-5-5' });
  const r = await l.esRecetaMedica({ tipo: 'image/jpeg', base64: jpg(9).base64 });
  assert.deepEqual(r, { esReceta: false, confianza: 'alta', que: 'selfie' });
  assert.equal(cuerpo.tool_choice.name, 'clasificar_foto'); assert.equal(cuerpo.max_tokens, 300);
  assert.equal(createLectorIA({}).activo, false, 'sin clave queda apagado');
});
