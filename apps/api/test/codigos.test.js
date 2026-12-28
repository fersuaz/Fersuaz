import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

// 28/12/2026: al pedir otro código, el anterior seguía llegando y la gente lo escribía: salía "El código no es correcto".
test('códigos: el anterior sigue sirviendo tras pedir otro (registro, verificación, 2 pasos y recuperar), por tipo de usuario', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const env = [];
  const correo = { activo: true, remitente: 'x', async enviar(m) { env.push(m); return { enviado: true }; } };
  let reloj = Date.parse('2026-12-28T15:00:00Z'); const avanzar = (min) => { reloj += min * 60e3; };
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), correo, sitio: 'https://fersuaz.net', sessionSecret: 'x'.repeat(40), now: () => new Date(reloj) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
  const cod = (para) => [...env].reverse().find((x) => x.para === para).texto.match(/es: (\d{6})/)[1];
  try {
    // Registro
    await call('POST', '/api/auth/registro/codigo', { email: 'nuevo@ejemplo.do', fullName: 'Nuevo Ejemplo' }); const r1 = cod('nuevo@ejemplo.do');
    avanzar(1.1); await call('POST', '/api/auth/registro/codigo', { email: 'nuevo@ejemplo.do', fullName: 'Nuevo Ejemplo' });
    assert.equal((await call('POST', '/api/auth/registro/verificar', { email: 'nuevo@ejemplo.do', codigo: r1 })).s, 200, 'registro: el primero sirve');
    for (const role of ['medico', 'dependiente', 'representante', 'supervisor', 'finanzas', 'gerencia', 'administrador']) {
      const email = `${role}@ejemplo.do`;
      await store.createUser({ fullName: `${role} Ejemplo`, email, status: 'activo', passwordHash: await hashPassword('ClaveEjemplo2026'), role });
      const tok = (await call('POST', '/api/auth/login', { email, password: 'ClaveEjemplo2026' })).b.token;
      await call('POST', '/api/auth/verificar-correo/enviar', {}, tok); const v1 = cod(email);
      avanzar(1.1); await call('POST', '/api/auth/verificar-correo/enviar', {}, tok); const v2 = cod(email);
      assert.notEqual(v1, v2);
      assert.equal((await call('POST', '/api/auth/verificar-correo', { codigo: v1 }, tok)).s, 200, `${role}: verificación con el primero`);
      assert.ok((await data.list('codigosCorreo', { correo: email })).every((x) => x.usadoEn), `${role}: tras confirmar, ningún código queda vivo`);
      await call('POST', '/api/auth/dos-factores', { activo: true }, tok);
      const d = (await call('POST', '/api/auth/login', { email, password: 'ClaveEjemplo2026' })).b.desafio; const k1 = cod(email);
      avanzar(14); await call('POST', '/api/auth/login/codigo/reenviar', { desafio: d }); avanzar(10);
      assert.equal((await call('POST', '/api/auth/login/codigo', { desafio: d, codigo: k1 })).s >= 400, true, `${role}: el primero venció a los 24 min`);
      assert.equal((await call('POST', '/api/auth/login/codigo', { desafio: d, codigo: cod(email) })).s, 200, `${role}: reenviar renueva el tiempo`);
      await call('POST', '/api/auth/recuperar', { email }); const c1 = cod(email); avanzar(1.1); await call('POST', '/api/auth/recuperar', { email });
      assert.equal((await call('POST', '/api/auth/recuperar/confirmar', { email, codigo: c1, nueva: 'NuevaClave2027' })).s, 200, `${role}: recuperar con el primero`);
      avanzar(2);
    }
  } finally { server.close(); }
});
