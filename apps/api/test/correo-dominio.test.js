import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { crearRevisorDominios, revisarCorreo, sugerirCorreo } from '../src/correo-dominio.js';
import { validateRegistration } from '../src/validation.js';

const errDns = (code) => Object.assign(new Error(code), { code });
// DNS de ejemplo: sin red. ejemplo-real.do recibe correo; no-existe.do no existe; nulo.do declara que no recibe (MX nulo).
const resolverEjemplo = (conteo = { n: 0 }) => ({
  async resolveMx(d) {
    conteo.n++;
    if (d === 'ejemplo-real.do' || d === 'gmail.com') return [{ exchange: 'mx.ejemplo-real.do', priority: 10 }];
    if (d === 'nulo.do') return [{ exchange: '.', priority: 0 }];
    if (d === 'caido.do') throw errDns('ESERVFAIL');
    throw errDns('ENOTFOUND');
  },
  async resolve4(d) { if (d === 'solo-a.do') return ['203.0.113.5']; throw errDns('ENOTFOUND'); },
});

test('sugerencias de errores típicos al escribir el dominio', () => {
  assert.equal(sugerirCorreo('ana@gmial.com'), 'ana@gmail.com');
  assert.equal(sugerirCorreo('ana@hotmail.con'), 'ana@hotmail.com');
  assert.equal(sugerirCorreo('ana@outlok.com'), 'ana@outlook.com');
  assert.equal(sugerirCorreo('ana@gmail.com'), null);
  assert.equal(sugerirCorreo('ana@empresa-ejemplo.do'), null);
});

test('revisor de dominios: existe, no existe, MX nulo, solo registro A, DNS caído y memoria', async () => {
  const conteo = { n: 0 };
  const r = crearRevisorDominios({ resolver: resolverEjemplo(conteo) });
  assert.equal(await r.estado('ejemplo-real.do'), 'existe');
  assert.equal(await r.estado('no-existe.do'), 'no_existe');
  assert.equal(await r.estado('nulo.do'), 'no_existe');
  assert.equal(await r.estado('solo-a.do'), 'existe');
  assert.equal(await r.estado('caido.do'), 'desconocido', 'si el DNS falla no se bloquea a nadie');
  const antes = conteo.n; await r.estado('ejemplo-real.do');
  assert.equal(conteo.n, antes, 'la respuesta se recuerda');
  const lento = crearRevisorDominios({ resolver: { resolveMx: () => new Promise(() => {}), resolve4: () => new Promise(() => {}) }, espera: 20 });
  assert.equal(await lento.estado('lento.do'), 'desconocido', 'con límite de tiempo');
});

test('revisarCorreo: desechable, parecido (y confirmado) y dominio inexistente', async () => {
  const rev = crearRevisorDominios({ resolver: resolverEjemplo() });
  assert.equal((await revisarCorreo('ejemplo@yopmail.com', rev)).motivo, 'desechable');
  const p = await revisarCorreo('ejemplo@gmial.com', rev);
  assert.equal(p.motivo, 'parecido'); assert.equal(p.sugerencia, 'ejemplo@gmail.com');
  assert.equal((await revisarCorreo('ejemplo@gmial.com', rev, { confirmado: true })).motivo, 'parecido', 'un error típico no se puede confirmar: hay que corregirlo');
  assert.equal((await revisarCorreo('ejemplo@no-existe.do', rev)).motivo, 'dominio');
  assert.equal(await revisarCorreo('ejemplo@ejemplo-real.do', rev), null);
});

test('validación: "Repite tu correo" debe coincidir', () => {
  const base = { fullName: 'Ejemplo Uno', email: 'ejemplo@ejemplo-real.do', role: 'representante', position: 'Visitador', password: 'clave123456', acceptsPrivacy: true, phone: '8095550101' };
  assert.equal(validateRegistration({ ...base, emailConfirm: 'ejmplo@ejemplo-real.do' }).errors.emailConfirm, 'Los dos correos no son iguales. Escríbelo otra vez con cuidado.');
  assert.equal(validateRegistration({ ...base, emailConfirm: ' Ejemplo@Ejemplo-Real.do ' }).errors.emailConfirm, undefined);
  assert.equal(validateRegistration(base).errors.emailConfirm, undefined, 'formularios viejos sin el campo');
});

test('registro y Mi cuenta rechazan dominios que no reciben correo; revisión en vivo', async () => {
  const store = new MemoryStore();
  const server = createServer(createApp({ store, data: new MemoryData(), files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), dominios: crearRevisorDominios({ resolver: resolverEjemplo() }) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const reg = (email, extra = {}) => call('POST', '/api/auth/register', { fullName: 'Ejemplo Registro', email, emailConfirm: email, sexo: 'F', role: 'dependiente', cargo: 'Dependiente', pharmacy: 'Farmacia Ejemplo', province: 'Espaillat', municipio: 'Moca', password: 'clave123456', acceptsPrivacy: true, phone: '8095550101', ...extra });
    let r = await reg('ejemplo@no-existe.do');
    assert.equal(r.status, 422); assert.match(r.body.fields.email, /no existe o no recibe correos/);
    r = await reg('ejemplo@gmial.com');
    assert.equal(r.status, 422); assert.equal(r.body.fields.emailSugerencia, 'ejemplo@gmail.com');
    r = await reg('ejemplo@ejemplo-real.do', { emailConfirm: 'ejmplo@ejemplo-real.do' });
    assert.equal(r.status, 422); assert.ok(r.body.fields.emailConfirm);
    r = await reg('ejemplo@ejemplo-real.do');
    assert.equal(r.status, 201, JSON.stringify(r.body));

    assert.deepEqual((await call('POST', '/api/auth/revisar-correo', { email: 'ana@ejemplo-real.do' })).body, { ok: true });
    const v = (await call('POST', '/api/auth/revisar-correo', { email: 'ana@hotmail.con' })).body;
    assert.equal(v.ok, false); assert.equal(v.sugerencia, 'ana@hotmail.com');
    assert.equal((await call('POST', '/api/auth/revisar-correo', { email: 'ana@nulo.do' })).body.motivo, 'dominio');

    await store.createUser({ fullName: 'Ejemplo Activo', email: 'activo@ejemplo-real.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'representante', position: 'Visitador' });
    const t = (await call('POST', '/api/auth/login', { email: 'activo@ejemplo-real.do', password: 'clave123456' })).body.token;
    r = await call('POST', '/api/auth/mis-datos', { correo: 'activo@no-existe.do' }, t);
    assert.equal(r.status, 422); assert.match(r.body.fields.correo, /no existe/);
    r = await call('POST', '/api/auth/mis-datos', { correo: 'activo@gmial.com' }, t);
    assert.equal(r.status, 422); assert.match(r.body.fields.correo, /¿quisiste decir activo@gmail\.com\?/);
    r = await call('POST', '/api/auth/mis-datos', { correo: 'nuevo@ejemplo-real.do' }, t);
    assert.equal(r.status, 200); assert.equal(r.body.item.email, 'nuevo@ejemplo-real.do');
  } finally { server.close(); }
});
