import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';

class CorreoPrueba { activo = true; enviados = []; falla = new Set(); async enviar(m) { if (this.falla.has(m.para)) throw new Error('MessageRejected: Address blacklisted.'); this.enviados.push(m); return { enviado: true }; } }
const codigoDe = (m) => m.asunto.match(/^(\d{6})/)[1];

test('registro con código al correo: obligatorio, verifica la cuenta y permite seguir tras 2 envíos', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const correo = new CorreoPrueba();
  let reloj = new Date('2026-12-19T13:00:00Z');
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), correo, sessionSecret: 'x'.repeat(40), now: () => reloj })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, b) => { const r = await fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const datos = (email, extra = {}) => ({ fullName: 'Ejemplo Registro', email, sexo: 'F', role: 'dependiente', cargo: 'Dependiente', pharmacy: 'Farmacia Ejemplo', province: 'Espaillat', municipio: 'Moca', password: 'clave123456', acceptsPrivacy: true, phone: '8095550101', ...extra });
  try {
    // Sin código no se crea la cuenta.
    let r = await call('/api/auth/register', datos('uno@ejemplo.do'));
    assert.equal(r.status, 422); assert.ok(r.body.fields.codigoCorreo);

    // Pide el código, falla una vez y luego lo escribe bien: la cuenta nace con el correo verificado.
    r = await call('/api/auth/registro/codigo', { email: 'uno@ejemplo.do', fullName: 'Ejemplo Registro' });
    assert.equal(r.status, 200); assert.equal(r.body.envios, 1); assert.equal(r.body.puedeSeguir, false);
    const codigo = codigoDe(correo.enviados.at(-1));
    assert.equal(correo.enviados.at(-1).para, 'uno@ejemplo.do');
    r = await call('/api/auth/registro/verificar', { email: 'uno@ejemplo.do', codigo: codigo === '000000' ? '111111' : '000000' });
    assert.equal(r.status, 422); assert.match(r.body.fields.codigoCorreo, /Te quedan 4/);
    r = await call('/api/auth/registro/verificar', { email: 'uno@ejemplo.do', codigo });
    assert.equal(r.body.verificado, true);
    r = await call('/api/auth/register', datos('uno@ejemplo.do'));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(r.body.user.correoVerificadoEn); assert.equal(r.body.user.passwordHash, undefined);
    assert.ok((await store.findUserByEmail('uno@ejemplo.do')).correoVerificadoEn);
    // El correo ya tiene cuenta: no se envía otro código.
    assert.equal((await call('/api/auth/registro/codigo', { email: 'uno@ejemplo.do' })).status, 409);

    // No le llega: con un solo envío no puede seguir; tras esperar y pedir otro, sí (sin verificar).
    await call('/api/auth/registro/codigo', { email: 'dos@ejemplo.do' });
    assert.equal((await call('/api/auth/register', datos('dos@ejemplo.do', { sinCodigo: true }))).status, 422);
    assert.equal((await call('/api/auth/registro/codigo', { email: 'dos@ejemplo.do' })).status, 429, 'espera de 60 segundos');
    reloj = new Date(reloj.getTime() + 61e3);
    r = await call('/api/auth/registro/codigo', { email: 'dos@ejemplo.do' });
    assert.equal(r.body.envios, 2); assert.equal(r.body.puedeSeguir, true);
    r = await call('/api/auth/register', datos('dos@ejemplo.do', { sinCodigo: true }));
    assert.equal(r.status, 201); assert.equal(r.body.user.correoVerificadoEn ?? null, null);

    // Amazon SES rechaza la dirección: se avisa y puede seguir.
    correo.falla.add('tres@ejemplo.do');
    r = await call('/api/auth/registro/codigo', { email: 'tres@ejemplo.do' });
    assert.equal(r.body.noEnviado, true); assert.equal(r.body.puedeSeguir, true);
    assert.equal((await call('/api/auth/register', datos('tres@ejemplo.do', { sinCodigo: true }))).status, 201);

    // Un código verificado sirve para una sola cuenta.
    const filas = await data.list('codigosRegistro', { correo: 'uno@ejemplo.do' });
    assert.ok(filas.some((x) => x.cuentaId));
  } finally { server.close(); }
});

test('sin Amazon SES activo el registro sigue como antes', async () => {
  const store = new MemoryStore();
  const server = createServer(createApp({ store, data: new MemoryData(), files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, b) => { const r = await fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    assert.deepEqual((await call('/api/auth/registro/codigo', { email: 'cuatro@ejemplo.do' })).body, { sinCorreo: true });
    const r = await call('/api/auth/register', { fullName: 'Ejemplo Cuatro', email: 'cuatro@ejemplo.do', sexo: 'M', role: 'dependiente', cargo: 'Dependiente', pharmacy: 'Farmacia Ejemplo', province: 'Espaillat', municipio: 'Moca', password: 'clave123456', acceptsPrivacy: true, phone: '8095550101' });
    assert.equal(r.status, 201);
  } finally { server.close(); }
});
