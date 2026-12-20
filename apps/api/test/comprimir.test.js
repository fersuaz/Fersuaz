import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

// Pide una ruta sin descomprimir sola (fetch descomprime): así se ve lo que llega por la red.
const crudo = (port, path, headers) => new Promise((ok, mal) => {
  const r = request({ host: '127.0.0.1', port, path, headers }, (res) => { const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, buf: Buffer.concat(b) })); });
  r.on('error', mal); r.end();
});

test('respuestas grandes van comprimidas con gzip si el navegador lo acepta; las pequeñas no', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const { port } = server.address();
  try {
    await store.createUser({ fullName: 'Admin Ejemplo', email: 'adm@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'administrador' });
    const r = await fetch(`http://127.0.0.1:${port}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'adm@x.do', password: 'clave123456' }) });
    const auth = { authorization: `Bearer ${(await r.json()).token}` };
    // Lista pequeña: sin comprimir.
    const chica = await crudo(port, '/api/catalogo/farmacias', { ...auth, 'accept-encoding': 'gzip, br' });
    assert.equal(chica.status, 200); assert.equal(chica.headers['content-encoding'], undefined);
    for (let i = 0; i < 300; i++) await data.insert('farmacias', { nombre: `Farmacia Ejemplo ${i}`, provincia: 'Santo Domingo', municipio: 'Santo Domingo Este', estado: 'activa' });
    const grande = await crudo(port, '/api/catalogo/farmacias', { ...auth, 'accept-encoding': 'gzip, br' });
    assert.equal(grande.headers['content-encoding'], 'gzip');
    assert.match(grande.headers.vary, /Accept-Encoding/);
    const lista = JSON.parse(gunzipSync(grande.buf));
    assert.equal(lista.items.length, 300);
    // Sin gzip en la petición: JSON normal, igual contenido.
    const plano = await crudo(port, '/api/catalogo/farmacias', auth);
    assert.equal(plano.headers['content-encoding'], undefined);
    assert.equal(JSON.parse(plano.buf).items.length, 300);
    assert.ok(grande.buf.length < plano.buf.length / 3, 'comprime al menos 3 veces');
  } finally { server.close(); }
});
