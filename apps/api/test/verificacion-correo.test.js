import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { enmascarar, correoCodigo, correoBienvenida } from '../src/verificacion-correo.js';

/** Correo de prueba: guarda lo que se "envía". */
class CorreoPrueba { activo = true; enviados = []; async enviar(m) { this.enviados.push(m); return { enviado: true }; } }
const codigoDe = (m) => m.texto.match(/\b(\d{6})\b/)[1];

test('verificación: enmascarar y plantillas sin mencionar otras empresas', () => {
  assert.equal(enmascarar('ana.perez@gmail.com'), 'an••••••@gmail.com');
  assert.equal(enmascarar('ab@x.do'), 'ab•••@x.do');
  assert.equal(enmascarar('sin-arroba'), '');
  const c = correoCodigo({ nombre: 'Ana', codigo: '012345' });
  assert.match(c.asunto, /^012345 es tu código de FERSUAZ\.NET$/); assert.match(c.html, /012345/); assert.match(c.texto, /15 minutos/);
  const b = correoBienvenida({ nombre: 'Ana', role: 'medico', sitio: 'https://fersuaz.net' });
  assert.equal(b.asunto, 'Bienvenido a FERSUAZ.NET'); assert.match(b.texto, /Cargar recetas/);
  assert.doesNotMatch(`${c.html}${c.texto}${b.html}${b.texto}`, /bill\s*supply/i);
});

test('verificación: apagada no molesta; activada pide código, bienvenida una vez, intentos y reenvío', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles(); const correo = new CorreoPrueba();
  let reloj = new Date('2026-12-07T13:00:00Z');
  const server = createServer(createApp({ store, data, files, correo, sitio: 'https://fersuaz.net', sessionSecret: 'x'.repeat(40), now: () => reloj })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    const mk = async (k, role, extra = {}) => {
      const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra });
      const r = await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' });
      return { u, t: r.body.token, login: r.body };
    };
    const adm = await mk('adm', 'administrador'); const med = await mk('med', 'medico');
    const rep = await mk('rep', 'representante', { position: 'Visitador' });

    // Apagada: nadie es bloqueado.
    assert.equal(med.login.user.verificarCorreo, false);
    assert.equal((await call('GET', '/api/aportes/mios', null, med.t)).status, 200);

    // Solo administración y gerencia la activan.
    assert.equal((await call('POST', '/api/correo/verificacion', { activa: true }, med.t)).status, 403);
    const act = await call('POST', '/api/correo/verificacion', { activa: true }, adm.t);
    assert.equal(act.status, 200); assert.equal(act.body.activa, true); assert.equal(act.body.verificados, 0);

    // Activada: se le RECUERDA confirmar el correo, pero el panel nunca se bloquea (decisión de la gerencia, dic. 2026).
    const yoMed = (await call('GET', '/api/auth/me', null, med.t)).body.user;
    assert.deepEqual([yoMed.verificarCorreo, yoMed.confirmarCorreo], [false, true]);
    assert.notEqual((await call('GET', '/api/aportes/mios', null, med.t)).status, 403, 'sigue trabajando sin confirmar');

    const env = await call('POST', '/api/auth/verificar-correo/enviar', null, med.t);
    assert.equal(env.status, 200); assert.equal(env.body.enviadoA, 'me•••@x.do');
    assert.equal(correo.enviados.length, 1); assert.equal(correo.enviados[0].para, 'med@x.do');
    const codigo = codigoDe(correo.enviados[0]);
    const [guardado] = await data.list('codigosCorreo', { userId: med.u.id });
    assert.ok(!JSON.stringify(guardado).includes(codigo), 'el código no se guarda en claro');

    // Reenvío inmediato: espera de 60 s.
    assert.equal((await call('POST', '/api/auth/verificar-correo/enviar', null, med.t)).status, 429);

    // Código mal escrito y código incorrecto.
    assert.equal((await call('POST', '/api/auth/verificar-correo', { codigo: '12' }, med.t)).status, 422);
    const malo = codigo === '000000' ? '111111' : '000000';
    const m1 = await call('POST', '/api/auth/verificar-correo', { codigo: malo }, med.t);
    assert.equal(m1.status, 422); assert.match(m1.body.error, /Te quedan 4 intento/);

    // Correcto: verificado, bienvenida enviada y ya entra.
    const ok = await call('POST', '/api/auth/verificar-correo', { codigo: `${codigo.slice(0, 3)} ${codigo.slice(3)}` }, med.t);
    assert.equal(ok.status, 200); assert.equal(ok.body.verificado, true);
    assert.equal(correo.enviados.length, 2); assert.equal(correo.enviados[1].asunto, 'Bienvenido a FERSUAZ.NET');
    assert.equal((await call('GET', '/api/aportes/mios', null, med.t)).status, 200);
    assert.equal((await call('POST', '/api/auth/verificar-correo', { codigo }, med.t)).body.verificado, true, 'repetir no reenvía bienvenida');
    assert.equal(correo.enviados.length, 2);
    assert.ok((await store.listAudit({ actions: ['correo_verificado'] })).length === 1);

    // Si cambia su correo, debe verificarlo de nuevo.
    reloj = new Date('2026-12-07T13:05:00Z');
    assert.equal((await call('POST', '/api/auth/mis-datos', { correo: 'med.nuevo@x.do' }, med.t)).status, 200);
    assert.equal((await call('GET', '/api/auth/me', null, med.t)).body.user.confirmarCorreo, true);

    // El código vence a los 15 minutos y 5 fallos lo anulan.
    await call('POST', '/api/auth/verificar-correo/enviar', null, rep.t);
    const cRep = codigoDe(correo.enviados.at(-1));
    reloj = new Date('2026-12-07T13:21:00Z');
    assert.equal((await call('POST', '/api/auth/verificar-correo', { codigo: cRep }, rep.t)).status, 410);
    await call('POST', '/api/auth/verificar-correo/enviar', null, rep.t);
    const cRep2 = codigoDe(correo.enviados.at(-1)); const mal = cRep2 === '999999' ? '888888' : '999999';
    for (let i = 0; i < 5; i++) await call('POST', '/api/auth/verificar-correo', { codigo: mal }, rep.t);
    assert.equal((await call('POST', '/api/auth/verificar-correo', { codigo: cRep2 }, rep.t)).status, 429);

    // Sin correo en la cuenta (usuario de representante): no se le pide.
    const sinCorreo = await store.createUser({ fullName: 'Sin Correo', email: null, username: 'sincorreo', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'representante', position: 'Vendedor' });
    const ls = await call('POST', '/api/auth/login', { email: 'sincorreo', password: 'clave123456' });
    assert.equal(ls.body.user.verificarCorreo, false, `${sinCorreo.id}`);
  } finally { server.close(); }
});

test('verificación: sin Amazon SES configurado no se puede activar ni bloquea a nadie', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    await store.createUser({ fullName: 'Adm Ejemplo', email: 'adm@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'administrador' });
    const t = (await call('POST', '/api/auth/login', { email: 'adm@x.do', password: 'clave123456' })).body.token;
    assert.equal((await call('POST', '/api/correo/verificacion', { activa: true }, t)).status, 409);
    await data.insert('configuracion', { clave: 'verificacion_correo', valor: { activa: true } });
    assert.equal((await call('GET', '/api/auth/me', null, t)).body.user.verificarCorreo, false);
  } finally { server.close(); }
});

test('recuperar la contraseña: código al correo, misma respuesta exista o no la cuenta, intentos y contraseña nueva', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const correo = new CorreoPrueba();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), correo, sitio: 'https://fersuaz.net', sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    await store.createUser({ fullName: 'Ana Ejemplo', email: 'ana@x.do', status: 'activo', passwordHash: await hashPassword('vieja123456'), role: 'dependiente' });
    const a = await call('POST', '/api/auth/recuperar', { email: 'ANA@x.do' });
    const b = await call('POST', '/api/auth/recuperar', { email: 'nadie@x.do' });
    assert.equal(a.status, 200); assert.equal(b.status, 200); assert.equal(a.body.mensaje, b.body.mensaje, 'no revela si existe');
    assert.equal(correo.enviados.length, 1); assert.match(correo.enviados[0].asunto, /recuperar tu acceso/);
    const codigo = codigoDe(correo.enviados[0]);
    // Pedir de nuevo enseguida: misma respuesta, no se envía otro.
    await call('POST', '/api/auth/recuperar', { email: 'ana@x.do' }); assert.equal(correo.enviados.length, 1);
    // El código de recuperar no sirve para verificar el correo, ni al revés.
    assert.equal((await call('POST', '/api/auth/recuperar/confirmar', { email: 'ana@x.do', codigo, nueva: 'corta' })).status, 422);
    const mal = codigo === '000000' ? '111111' : '000000';
    const m = await call('POST', '/api/auth/recuperar/confirmar', { email: 'ana@x.do', codigo: mal, nueva: 'NuevaClave2026' });
    assert.equal(m.status, 422); assert.match(m.body.error, /Te quedan 4/);
    const ok = await call('POST', '/api/auth/recuperar/confirmar', { email: 'ana@x.do', codigo, nueva: 'NuevaClave2026' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await call('POST', '/api/auth/login', { email: 'ana@x.do', password: 'NuevaClave2026' })).status, 200);
    assert.equal((await call('POST', '/api/auth/login', { email: 'ana@x.do', password: 'vieja123456' })).status, 401);
    assert.equal((await call('POST', '/api/auth/recuperar/confirmar', { email: 'ana@x.do', codigo, nueva: 'OtraClave2026' })).status, 410, 'el código se usa una vez');
    const u = await store.findUserByEmail('ana@x.do'); assert.ok(u.correoVerificadoEn, 'recibir el código verifica el correo');
  } finally { server.close(); }
});

test('explicarSes: dice en español qué pasó con Amazon', async () => {
  const { explicarSes } = await import('../src/correo.js');
  assert.match(explicarSes('SES respondió 400: Email address is not verified. The following identities failed', 'a@x.do'), /modo de prueba/);
  assert.match(explicarSes('SES respondió 403: The security token included in the request is invalid'), /claves/);
  assert.match(explicarSes('SES respondió 403: User is not authorized to perform ses:SendEmail'), /permiso/);
});

test('verificación: si Amazon no entrega el código, nadie queda bloqueado y se dice el motivo', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const correo = { activo: true, async enviar() { throw new Error('SES respondió 400: Email address is not verified. The following identities failed the check'); } };
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), correo, sitio: 'https://fersuaz.net', sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    await store.createUser({ fullName: 'Adm Ejemplo', email: 'adm@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'administrador' });
    const t = (await call('POST', '/api/auth/login', { email: 'adm@x.do', password: 'clave123456' })).body.token;
    assert.equal((await call('POST', '/api/correo/verificacion', { activa: true }, t)).status, 200);
    assert.equal((await call('GET', '/api/auth/me', null, t)).body.user.confirmarCorreo, true);
    const env = await call('POST', '/api/auth/verificar-correo/enviar', null, t);
    assert.equal(env.status, 200); assert.equal(env.body.noEnviado, true); assert.match(env.body.motivo, /modo de prueba/);
    assert.equal((await call('GET', '/api/auth/me', null, t)).body.user.verificarCorreo, false, 'ya no se le pide');
    assert.equal((await call('GET', '/api/correo/verificacion', null, t)).status, 200, 'puede entrar al panel y apagarla');
    const pr = await call('POST', '/api/correo/prueba', null, t);
    assert.equal(pr.status, 409); assert.match(pr.body.error, /modo de prueba/);
  } finally { server.close(); }
});
