import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { createLectorIA } from '../src/lector-ia.js';

const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `v-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n]).toString('base64') });

test('fecha del voucher con IA: se lee después de guardar; si no coincide, la revisión lo dice y no sale como listo', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const leidas = { 1: { fecha: '2026-12-18', nota: null }, 2: { fecha: '2026-12-15', nota: null }, 3: { fecha: null, nota: 'Foto borrosa' } };
  const lectorFecha = { activo: true, leerFechaVoucher: async ({ base64 }) => leidas[Buffer.from(base64, 'base64')[4]] };
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-20T15:00:00Z'), lectorFecha })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  try {
    const ph = await hashPassword('clave123456');
    const farm = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', farmaciaId: farm.id });
    await store.createUser({ fullName: 'Admin Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: ph, role: 'administrador' });
    const td = (await call('POST', '/api/auth/login', { email: 'd@x.do', password: 'clave123456' })).body.token;
    const ta = (await call('POST', '/api/auth/login', { email: 'a@x.do', password: 'clave123456' })).body.token;
    const ids = [];
    for (const n of [1, 2, 3]) { const r = await call('POST', '/api/vouchers', { fecha: '2026-12-18', foto: jpg(n) }, td); assert.equal(r.status, 201, JSON.stringify(r.body)); ids.push(r.body.item.id); }
    await new Promise((r) => setTimeout(r, 30)); // la lectura corre en segundo plano
    assert.equal((await data.get('vouchers', ids[0])).fechaLeida, '2026-12-18');
    assert.equal((await data.get('vouchers', ids[1])).fechaLeida, '2026-12-15');
    const v3 = await data.get('vouchers', ids[2]); assert.equal(v3.fechaLeida, null); assert.equal(v3.fechaLeidaNota, 'Foto borrosa');
    const lista = new Map((await call('GET', '/api/vouchers?estado=pendiente', null, ta)).body.items.map((v) => [v.id, v]));
    assert.ok(!lista.get(ids[0]).revisarPor.some((m) => /La foto dice/.test(m)));
    assert.ok(lista.get(ids[1]).revisarPor.includes('La foto dice 2026-12-15 y se eligió 2026-12-18'));
    assert.ok(!lista.get(ids[2]).revisarPor.some((m) => /La foto dice/.test(m)), 'si no se pudo leer, no se inventa un problema');
  } finally { server.close(); }
});

test('lector de fecha: desactivado no llama a nadie; con clave pide solo la fecha y descarta lo que no es fecha', async () => {
  const apagado = createLectorIA({});
  assert.equal(apagado.activo, false);
  await assert.rejects(apagado.leerFechaVoucher({ tipo: 'image/jpeg', base64: 'AA==' }), /desactivada/);
  const pedidos = [];
  const fetchImpl = async (u, o) => { pedidos.push(JSON.parse(o.body)); const fecha = pedidos.length === 1 ? '2026-12-05' : '5 de diciembre'; return { ok: true, json: async () => ({ content: [{ type: 'tool_use', name: 'registrar_fecha', input: { fecha } }] }) }; };
  const l = createLectorIA({ apiKey: 'clave-de-ejemplo', fetchImpl, modelo: 'claude-haiku-5-5' });
  assert.deepEqual(await l.leerFechaVoucher({ tipo: 'image/jpeg', base64: 'AA==' }), { fecha: '2026-12-05', nota: null });
  assert.deepEqual(await l.leerFechaVoucher({ tipo: 'image/jpeg', base64: 'AA==' }), { fecha: null, nota: null });
  assert.equal(pedidos[0].model, 'claude-haiku-5-5'); assert.equal(pedidos[0].max_tokens, 300);
  assert.equal(pedidos[0].tool_choice.name, 'registrar_fecha');
});
