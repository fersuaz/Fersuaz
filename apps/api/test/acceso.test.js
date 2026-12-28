import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { distancia } from '../src/acceso.js';

test('distancia entre correos parecidos', () => {
  assert.equal(distancia('ana@gmail.com', 'ana@gmial.com'), 2);
  assert.equal(distancia('abc', 'abc'), 0);
});

test('revisar acceso: correo con mayúsculas, intentos registrados, parecidos y restablecer', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (email, role, extra = {}) => store.createUser({ fullName: `${role} Ejemplo`, email, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra });
    await mk('adm@x.do', 'administrador'); await mk('sup@x.do', 'supervisor');
    // Correo guardado con mayúsculas (cuentas antiguas): ahora entra igual.
    const dep = await mk('Ejemplo.Dep@Gmail.com ', 'dependiente');
    const login = async (e, p) => call('POST', '/api/auth/login', { email: e, password: p });
    assert.equal((await login('ejemplo.dep@gmail.com', 'clave123456')).status, 200, 'sin importar mayúsculas ni espacios');
    assert.equal((await login('ejemplo.dep@gmail.com', 'otra-clave-1')).status, 401);
    assert.equal((await login('ejemplo.dep@gmial.com', 'clave123456')).status, 401);
    const adm = (await login('adm@x.do', 'clave123456')).body.token; const sup = (await login('sup@x.do', 'clave123456')).body.token;

    const r = (await call('GET', '/api/usuarios/acceso?login=EJEMPLO.DEP@gmail.com', null, adm)).body;
    assert.equal(r.cuentas.length, 1);
    const c = r.cuentas[0];
    assert.deepEqual(c.intentos.map((i) => i.motivo), ['Contraseña incorrecta', 'Entró']);
    assert.ok(c.ultimoIngreso);
    assert.ok(c.diagnostico.some((d) => d.includes('mayúsculas')) && c.diagnostico.some((d) => d.includes('incorrecta')));
    assert.ok(!JSON.stringify(r).includes('passwordHash') && !JSON.stringify(r).includes('clave123456'), 'nunca la contraseña');

    const n = (await call('GET', '/api/usuarios/acceso?login=ejemplo.dep@gmial.com', null, adm)).body;
    assert.equal(n.cuentas.length, 0);
    assert.equal(n.parecidos[0].correo.trim(), 'Ejemplo.Dep@Gmail.com', 'avisa del correo casi igual');
    assert.equal(n.intentosSinCuenta[0].motivo, 'No hay cuenta con ese correo o usuario');

    // Supervisión ve pero no restablece; la administración sí.
    assert.equal((await call('GET', '/api/usuarios/acceso?login=adm@x.do', null, sup)).status, 200);
    assert.equal((await call('POST', `/api/usuarios/${dep.id}/restablecer-clave`, null, sup)).status, 403);
    const x = (await call('POST', `/api/usuarios/${dep.id}/restablecer-clave`, null, adm)).body;
    assert.ok(x.claveTemporal && x.claveTemporal.length === 10);
    const e = await login('ejemplo.dep@gmail.com', x.claveTemporal);
    assert.equal(e.status, 200); assert.equal(e.body.user.debeCambiarClave, true);
    const dep2 = await login('ejemplo.dep@gmail.com', 'clave123456'); assert.equal(dep2.status, 401, 'la anterior deja de servir');
    assert.equal((await call('GET', '/api/usuarios/acceso?login=adm@x.do', null, e.body.token)).status, 403, 'la dependiente no revisa accesos');

    // Por nombre o teléfono: médico con cuenta esperando aprobación y ficha del catálogo sin cuenta.
    const medPend = await store.createUser({ fullName: 'José Luis Santiago Ejemplo', email: 'jls@x.do', phone: '809-555-0199', status: 'pendiente_aprobacion', passwordHash: await hashPassword('clave123456'), role: 'medico' });
    await data.insert('medicos', { nombre: 'Liliana Delgado Concepción', especialidad: 'Emergenciología', centro: 'Hospital Ejemplo', provincia: 'Santo Domingo', municipio: 'Por confirmar', estado: 'validado', telefono: '829-555-0175', usuarioId: null });
    await data.insert('medicos', { nombre: 'Jose Luis Santiago Ejemplo', estado: 'validado', usuarioId: medPend.id, provincia: 'Santiago', municipio: 'Santiago' });
    const jl = (await call('GET', '/api/usuarios/acceso?login=jose luis santiago', null, sup)).body;
    assert.equal(jl.porNombre, true); assert.equal(jl.cuentas.length, 1); assert.equal(jl.cuentas[0].estado, 'Esperando aprobación');
    assert.match(jl.cuentas[0].diagnostico[0], /Cuentas externas › Pendientes/);
    assert.equal(jl.fichasSinCuenta.length, 0, 'la ficha unida a su cuenta no sale como sin cuenta');
    const li = (await call('GET', '/api/usuarios/acceso?login=Liliana Delgado', null, sup)).body;
    assert.equal(li.cuentas.length, 0); assert.equal(li.fichasSinCuenta[0].nombre, 'Liliana Delgado Concepción');
    assert.equal((await call('GET', '/api/usuarios/acceso?login=829-555-0175', null, sup)).body.fichasSinCuenta.length, 1, 'por teléfono');
    assert.equal((await call('GET', '/api/usuarios/acceso?login=8095550199', null, sup)).body.cuentas[0].correo, 'jls@x.do');
    // Catálogo: columna de acceso solo para quien revisa accesos
    const cat = (await call('GET', '/api/catalogo/medicos', null, sup)).body.items;
    assert.deepEqual(cat.map((m) => m.acceso).sort(), ['pendiente_aprobacion', 'sin_cuenta']);
    assert.equal((await call('GET', '/api/catalogo/medicos', null, e.body.token)).body.items?.[0]?.acceso, undefined);
  } finally { server.close(); }
});
