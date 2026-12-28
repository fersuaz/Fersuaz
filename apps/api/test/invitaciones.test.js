import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { rolesQuePuedeInvitar } from '../src/invitaciones.js';

class CorreoPrueba { activo = true; enviados = []; async enviar(m) { this.enviados.push(m); return { enviado: true }; } }

test('invitaciones: quién invita qué rol', () => {
  assert.deepEqual(rolesQuePuedeInvitar({ role: 'administrador', status: 'activo' }), ['supervisor', 'finanzas', 'gerencia', 'administrador']);
  assert.deepEqual(rolesQuePuedeInvitar({ role: 'gerencia', status: 'activo' }), ['supervisor', 'finanzas']);
  assert.deepEqual(rolesQuePuedeInvitar({ role: 'supervisor', status: 'activo' }), []);
  assert.deepEqual(rolesQuePuedeInvitar({ role: 'administrador', status: 'inactivo' }), []);
});

test('invitaciones: invitar, aceptar con contraseña, reenviar, anular, vencer y contraseña temporal', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const correo = new CorreoPrueba();
  let reloj = new Date('2026-12-27T13:00:00Z');
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), correo, sitio: 'https://fersuaz.net', sessionSecret: 'x'.repeat(40), now: () => reloj })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  const enlace = () => new URL(correo.enviados.at(-1).texto.match(/Crea tu contraseña aquí: (\S+)/)[1]);
  try {
    const tok = {};
    for (const [k, role] of Object.entries({ adm: 'administrador', ger: 'gerencia', sup: 'supervisor' })) {
      await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role });
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    // Permisos
    assert.equal((await call('POST', '/api/personal/invitar', { nombre: 'Luis Ejemplo', email: 'luis@x.do', rol: 'finanzas' }, tok.sup)).status, 403);
    assert.equal((await call('POST', '/api/personal/invitar', { nombre: 'Rosa Ejemplo', email: 'rosa@x.do', rol: 'gerencia' }, tok.ger)).status, 403);
    assert.equal((await call('GET', '/api/personal', null, tok.sup)).status, 403);
    const mal = await call('POST', '/api/personal/invitar', { nombre: 'Luis', email: 'no-es-correo', rol: 'x' }, tok.ger);
    assert.equal(mal.status, 422); assert.ok(mal.body.fields.nombre && mal.body.fields.email && mal.body.fields.rol);
    assert.equal((await call('POST', '/api/personal/invitar', { nombre: 'Ana Ejemplo', email: 'adm@x.do', rol: 'finanzas' }, tok.ger)).body.fields.email, 'Ya existe una cuenta con ese correo.');

    // Invitar y aceptar
    const inv = await call('POST', '/api/personal/invitar', { nombre: 'Luis Ejemplo Gómez', email: 'Luis@X.do', telefono: '809-555-0101', rol: 'finanzas' }, tok.ger);
    assert.equal(inv.status, 201); assert.equal(inv.body.enviado, true);
    const m = correo.enviados.at(-1);
    assert.equal(m.para, 'luis@x.do'); assert.match(m.html, /Crear mi contraseña/); assert.match(m.html, /Finanzas/); assert.doesNotMatch(m.html, /bill\s*supply/i);
    assert.equal((await call('POST', '/api/personal/invitar', { nombre: 'Luis Ejemplo', email: 'luis@x.do', rol: 'finanzas' }, tok.ger)).body.fields.email, 'Ya tiene una invitación vigente: reenvíala desde la lista.');
    let l = enlace();
    const lista = (await call('GET', '/api/personal', null, tok.ger)).body;
    assert.equal(lista.items[0].estado, 'invitado'); assert.deepEqual(lista.roles, ['supervisor', 'finanzas']);
    // Reenviar: el enlace viejo deja de servir
    assert.equal((await call('POST', `/api/personal/invitaciones/${inv.body.invitacion.id}/reenviar`, {}, tok.ger)).body.enviado, true);
    assert.equal((await call('GET', `/api/invitacion?i=${l.searchParams.get('i')}&t=${l.searchParams.get('t')}`)).status, 410);
    l = enlace();
    const ver = await call('GET', `/api/invitacion?i=${l.searchParams.get('i')}&t=${l.searchParams.get('t')}`);
    assert.equal(ver.status, 200); assert.equal(ver.body.rolNombre, 'Finanzas');
    assert.equal((await call('POST', '/api/invitacion/aceptar', { i: l.searchParams.get('i'), t: l.searchParams.get('t'), password: 'corta' })).status, 422);
    const ac = await call('POST', '/api/invitacion/aceptar', { i: l.searchParams.get('i'), t: l.searchParams.get('t'), password: 'ClaveEjemplo2026' });
    assert.equal(ac.status, 200, JSON.stringify(ac.body));
    const u = await store.findUserByEmail('luis@x.do');
    assert.equal(u.role, 'finanzas'); assert.equal(u.status, 'activo'); assert.ok(u.correoVerificadoEn);
    assert.equal((await call('POST', '/api/auth/login', { email: 'luis@x.do', password: 'ClaveEjemplo2026' })).status, 200);
    assert.equal((await call('POST', '/api/invitacion/aceptar', { i: l.searchParams.get('i'), t: l.searchParams.get('t'), password: 'ClaveEjemplo2026' })).status, 410, 'una sola vez');

    // Anular y vencer
    const i2 = (await call('POST', '/api/personal/invitar', { nombre: 'Carla Ejemplo', email: 'carla@x.do', rol: 'supervisor' }, tok.ger)).body.invitacion;
    const l2 = enlace();
    assert.equal((await call('POST', `/api/personal/invitaciones/${i2.id}/anular`, {}, tok.ger)).status, 200);
    assert.equal((await call('GET', `/api/invitacion?i=${l2.searchParams.get('i')}&t=${l2.searchParams.get('t')}`)).status, 410);
    await call('POST', '/api/personal/invitar', { nombre: 'Pedro Ejemplo', email: 'pedro@x.do', rol: 'gerencia' }, tok.adm);
    const l3 = enlace();
    reloj = new Date('2027-01-04T13:00:01Z');
    assert.equal((await call('GET', `/api/invitacion?i=${l3.searchParams.get('i')}&t=${l3.searchParams.get('t')}`)).status, 410);
    assert.equal((await call('GET', '/api/personal', null, tok.adm)).body.items.find((x) => x.email === 'pedro@x.do').estado, 'vencida');

    // Sin correo: contraseña temporal
    const t = await call('POST', '/api/personal/invitar', { nombre: 'José Ejemplo Núñez', rol: 'supervisor', sinCorreo: true }, tok.ger);
    assert.equal(t.status, 201); assert.equal(t.body.credenciales.usuario, 'jejemplo');
    const lt = await call('POST', '/api/auth/login', { email: 'jejemplo', password: t.body.credenciales.claveTemporal });
    assert.equal(lt.status, 200); assert.equal(lt.body.user.debeCambiarClave, true);
  } finally { server.close(); }
});
