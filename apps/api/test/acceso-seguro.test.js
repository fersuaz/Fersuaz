import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { cbor, nombreDispositivo, rpDe } from '../src/llaves.js';

const ORIGEN = 'https://fersuaz.net';
const sha = (b) => createHash('sha256').update(b).digest();
const b64u = (b) => Buffer.from(b).toString('base64url');
// CBOR mínimo para armar respuestas de un dispositivo de ejemplo.
function enc(v) {
  const cab = (t, n) => (n < 24 ? Buffer.from([(t << 5) | n]) : n < 256 ? Buffer.from([(t << 5) | 24, n]) : Buffer.from([(t << 5) | 25, n >> 8, n & 255]));
  if (typeof v === 'number') return v >= 0 ? cab(0, v) : cab(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([cab(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([cab(3, b.length), b]); }
  if (v instanceof Map) return Buffer.concat([cab(5, v.size), ...[...v].flatMap(([k, x]) => [enc(k), enc(x)])]);
  throw new Error('tipo');
}
function dispositivo() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = Buffer.from('credencial-de-ejemplo-1234567890');
  const cose = enc(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
  let contador = 0;
  const registrar = (challenge, { origen = ORIGEN, rp = 'fersuaz.net' } = {}) => {
    const cd = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: origen }));
    const ad = Buffer.concat([sha(rp), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, credId.length]), credId, cose]);
    return { clientDataJSON: b64u(cd), attestationObject: b64u(enc(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad]]))), transports: ['internal'] };
  };
  const entrar = (challenge, { origen = ORIGEN, flags = 0x05, sube = 0 } = {}) => {
    contador += sube;
    const cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: origen }));
    const c = Buffer.alloc(4); c.writeUInt32BE(contador);
    const ad = Buffer.concat([sha('fersuaz.net'), Buffer.from([flags]), c]);
    const firma = sign('sha256', Buffer.concat([ad, sha(cd)]), privateKey);
    return { id: b64u(credId), clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(firma), userHandle: null };
  };
  return { registrar, entrar };
}

async function montar() {
  const store = new MemoryStore(); const data = new MemoryData(); const correos = [];
  const correo = { activo: true, enviar: async (m) => { correos.push(m); return { enviado: true }; } };
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), correo, allowedOrigins: [ORIGEN, 'https://www.fersuaz.net'] })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t, h = {}) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...h, ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const ph = await hashPassword('clave123456');
  const u = await store.createUser({ fullName: 'Ana Ejemplo', email: 'ana@ejemplo.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
  await store.updateUser(u.id, { correoVerificadoEn: '2026-12-01T00:00:00Z' });
  return { store, data, correos, server, call, u };
}

test('2 pasos por correo: opcional; con él activo, la contraseña sola no da sesión; el código sí (una vez)', async () => {
  const { correos, server, call, store, u } = await montar();
  try {
    const login = () => call('POST', '/api/auth/login', { email: 'ana@ejemplo.do', password: 'clave123456' });
    const t0 = (await login()).body.token; assert.ok(t0, 'sin activarlo entra como siempre');
    assert.equal((await call('POST', '/api/auth/dos-factores', { activo: true }, t0)).body.dosFactores, true);
    const r = await login();
    assert.equal(r.body.token, undefined, 'sin código no hay sesión'); assert.equal(r.body.dosFactores, true); assert.match(r.body.enviadoA, /^an•+@ejemplo\.do$/);
    const codigo = correos.at(-1).asunto.slice(0, 6); assert.match(codigo, /^\d{6}$/);
    const otro = codigo === '000000' ? '111111' : '000000';
    const mal = await call('POST', '/api/auth/login/codigo', { desafio: r.body.desafio, codigo: otro });
    assert.equal(mal.status, 422); assert.match(mal.body.error, /Te quedan 4/);
    const ok = await call('POST', '/api/auth/login/codigo', { desafio: r.body.desafio, codigo });
    assert.equal(ok.status, 200); assert.ok(ok.body.token); assert.equal(ok.body.user.dosFactores, true); assert.equal(ok.body.user.passwordHash, undefined);
    assert.equal((await call('POST', '/api/auth/login/codigo', { desafio: r.body.desafio, codigo })).status, 401, 'el desafío no se reusa');
    // Quitarlo pide la contraseña.
    assert.equal((await call('POST', '/api/auth/dos-factores', { activo: false, clave: 'otra' }, ok.body.token)).status, 422);
    assert.equal((await call('POST', '/api/auth/dos-factores', { activo: false, clave: 'clave123456' }, ok.body.token)).body.dosFactores, false);
    assert.ok((await login()).body.token);
    // Sin correo confirmado no se puede activar.
    await store.updateUser(u.id, { correoVerificadoEn: null });
    assert.equal((await call('POST', '/api/auth/dos-factores', { activo: true }, ok.body.token)).status, 409);
  } finally { server.close(); }
});

test('Face ID (llave de acceso): activar en Mi cuenta, entrar sin contraseña ni código, y lo que se rechaza', async () => {
  const { server, call, data } = await montar();
  try {
    const t = (await call('POST', '/api/auth/login', { email: 'ana@ejemplo.do', password: 'clave123456' })).body.token;
    await call('POST', '/api/auth/dos-factores', { activo: true }, t); // con 2 pasos activo: Face ID igual entra directo
    const disp = dispositivo();
    const op = (await call('POST', '/api/auth/llaves/opciones', null, t)).body;
    assert.equal(op.rp.id, 'fersuaz.net'); assert.equal(op.authenticatorSelection.userVerification, 'required');
    const reg = await call('POST', '/api/auth/llaves', disp.registrar(op.challenge), t, { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1' });
    assert.equal(reg.status, 201, JSON.stringify(reg.body)); assert.equal(reg.body.item.nombre, 'iPhone · Safari');
    const k = (await data.list('llavesAcceso'))[0];
    assert.equal(k.clavePublica.kty, 'EC'); assert.ok(!('d' in k.clavePublica), 'solo la clave pública');
    // Otro sitio no puede registrar.
    const op2 = (await call('POST', '/api/auth/llaves/opciones', null, t)).body;
    assert.equal((await call('POST', '/api/auth/llaves', disp.registrar(op2.challenge, { origen: 'https://fersuaz-falso.net' }), t)).status, 422, 'con sesión: 422, no 401 (no cierra la sesión)');

    const e1 = (await call('POST', '/api/auth/llave/opciones')).body;
    const entra = await call('POST', '/api/auth/llave/entrar', disp.entrar(e1.challenge));
    assert.equal(entra.status, 200, JSON.stringify(entra.body)); assert.ok(entra.body.token); assert.equal(entra.body.user.email, 'ana@ejemplo.do');
    assert.equal((await call('POST', '/api/auth/llave/entrar', disp.entrar(e1.challenge))).status, 401, 'el mismo desafío no sirve dos veces');
    const e2 = (await call('POST', '/api/auth/llave/opciones')).body;
    assert.equal((await call('POST', '/api/auth/llave/entrar', disp.entrar(e2.challenge, { flags: 0x01 }))).status, 401, 'sin Face ID (solo toque) no');
    const e3 = (await call('POST', '/api/auth/llave/opciones')).body;
    const firmaMala = disp.entrar(e3.challenge); firmaMala.signature = b64u(Buffer.alloc(70, 1));
    assert.equal((await call('POST', '/api/auth/llave/entrar', firmaMala)).status, 401, 'firma falsa no');
    const e4 = (await call('POST', '/api/auth/llave/opciones')).body;
    assert.equal((await call('POST', '/api/auth/llave/entrar', disp.entrar(e4.challenge, { origen: 'https://otro.do' }))).status, 401, 'otro origen no');
    // Contador: si el dispositivo lo sube y luego no, se rechaza (llave copiada).
    const e5 = (await call('POST', '/api/auth/llave/opciones')).body;
    assert.equal((await call('POST', '/api/auth/llave/entrar', disp.entrar(e5.challenge, { sube: 3 }))).status, 200);
    const e6 = (await call('POST', '/api/auth/llave/opciones')).body;
    assert.equal((await call('POST', '/api/auth/llave/entrar', disp.entrar(e6.challenge))).status, 401);
    // Listar y quitar.
    const lista = (await call('GET', '/api/auth/llaves', null, t)).body;
    assert.equal(lista.items.length, 1); assert.equal(lista.dosFactores, true);
    assert.equal((await call('POST', `/api/auth/llaves/${lista.items[0].id}/quitar`, null, t)).body.ok, true);
    const e7 = (await call('POST', '/api/auth/llave/opciones')).body;
    assert.equal((await call('POST', '/api/auth/llave/entrar', disp.entrar(e7.challenge, { sube: 1 }))).status, 401, 'quitada ya no entra');
  } finally { server.close(); }
});

test('utilidades de llaves', () => {
  assert.equal(rpDe(['https://www.fersuaz.net', 'https://fersuaz.net']), 'fersuaz.net');
  assert.equal(rpDe(['http://127.0.0.1:8099']), 'localhost');
  assert.equal(nombreDispositivo('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36'), 'Android · Chrome');
  assert.deepEqual([...cbor(enc(new Map([[1, 2], ['a', Buffer.from([1])]]))).valor], [[1, 2], ['a', Buffer.from([1])]]);
});
