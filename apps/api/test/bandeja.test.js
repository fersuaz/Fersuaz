// Bandeja de recetas: fotos compartidas desde WhatsApp (Atajo del iPhone, Android, número de WhatsApp). Datos de ejemplo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { telefonoClave } from '../src/bandeja.js';

// JPEG mínimo (firma FF D8 FF) con bytes distintos por foto
const foto = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`ejemplo-${n}`)]).toString('base64');
const AHORA = new Date('2027-01-15T15:00:00Z');

async function montar(extra = {}) {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => AHORA, whatsappEnv: {}, ...extra })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t, h = {}) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }), ...h }, body: b && (typeof b === 'string' ? b : JSON.stringify(b)) }); const txt = await r.text(); let body; try { body = JSON.parse(txt); } catch { body = txt; } return { status: r.status, body }; };
  const ph = await hashPassword('clave123456');
  const med = await store.createUser({ fullName: 'Dr. Ejemplo', email: 'm@x.do', phone: '809-555-0101', status: 'activo', passwordHash: ph, role: 'medico' });
  await store.createUser({ fullName: 'Rep Ejemplo', email: 'r@x.do', phone: '8295550202', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
  await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', position: 'Dependiente' });
  await data.insert('medicos', { nombre: 'Ejemplo', estado: 'activo', usuarioId: med.id, provincia: 'Santo Domingo', municipio: 'Santo Domingo Este', lugares: [] });
  const tok = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
  return { store, data, server, call, tok, med };
}

test('bandeja: subir, no repetir, cargar como recetas y quitar', async () => {
  const { server, call, tok, data } = await montar();
  try {
    const tm = await tok('m@x.do');
    assert.equal((await call('POST', '/api/bandeja', { adjunto: { base64: foto(1), tipo: 'image/jpeg' } }, tm)).status, 201);
    assert.equal((await call('POST', '/api/bandeja', { adjunto: { base64: foto(2), tipo: 'image/jpeg' } }, tm)).status, 201);
    assert.equal((await call('POST', '/api/bandeja', { adjunto: { base64: foto(3), tipo: 'image/jpeg' } }, tm)).status, 201);
    const rep = await call('POST', '/api/bandeja', { adjunto: { base64: foto(1), tipo: 'image/jpeg' } }, tm);
    assert.equal(rep.body.repetida, true, 'la misma foto no entra dos veces');
    let l = (await call('GET', '/api/bandeja', null, tm)).body;
    assert.equal(l.items.length, 3); assert.equal(l.esMedico, true);
    const f = await fetch(`http://127.0.0.1:${server.address().port}/api/bandeja/${l.items[0].id}/foto`, { headers: { authorization: `Bearer ${tm}` } });
    assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'image/jpeg');
    assert.equal((await call('POST', '/api/bandeja/quitar', { ids: [l.items[2].id] }, tm)).body.descartadas, 1);
    const c = (await call('POST', '/api/bandeja/cargar', { ids: l.items.map((x) => x.id), fecha: '2027-01-10' }, tm)).body;
    assert.equal(c.cargadas, 2, 'la quitada no se carga');
    const recetas = await data.list('recetas');
    assert.equal(recetas.length, 2); assert.ok(recetas.every((r) => r.estado === 'pendiente' && r.fecha === '2027-01-10' && r.adjunto?.clave));
    l = (await call('GET', '/api/bandeja', null, tm)).body;
    assert.equal(l.items.length, 0); assert.equal(l.cargadasHoy, 2);
    // Otra vez la misma foto después de cargada: queda marcada como repetida, no se carga dos veces
    const otra = (await call('POST', '/api/bandeja', { adjunto: { base64: foto(2), tipo: 'image/jpeg' } }, tm)).body;
    assert.equal(otra.repetida, true); assert.equal(otra.item.estado, 'cargada');
    // Mes anterior: la regla de siempre la frena, y el error se dice una sola vez
    await call('POST', '/api/bandeja', { adjunto: { base64: foto(4), tipo: 'image/jpeg' } }, tm);
    await call('POST', '/api/bandeja', { adjunto: { base64: foto(5), tipo: 'image/jpeg' } }, tm);
    const pend = (await call('GET', '/api/bandeja', null, tm)).body.items.filter((x) => x.estado === 'pendiente');
    const mal = (await call('POST', '/api/bandeja/cargar', { ids: pend.map((x) => x.id), fecha: '2026-12-20' }, tm)).body;
    assert.equal(mal.cargadas, 0); assert.equal(mal.detalle.length, 1); assert.match(mal.detalle[0].error, /mes/i);
  } finally { server.close(); }
});

test('bandeja: solo médicos y representantes que cargan recetas', async () => {
  const { server, call, tok } = await montar();
  try {
    assert.equal((await call('GET', '/api/bandeja', null, await tok('d@x.do'))).status, 403);
    assert.equal((await call('GET', '/api/bandeja', null, await tok('r@x.do'))).status, 200);
    assert.equal((await call('GET', '/api/bandeja', null)).status, 401);
  } finally { server.close(); }
});

test('Atajo del iPhone: entra con el código personal; al anularlo deja de servir', async () => {
  const { server, call, tok } = await montar();
  try {
    const tm = await tok('m@x.do');
    assert.equal((await call('GET', '/api/bandeja/codigo', null, tm)).body.activo, false);
    const { codigo } = (await call('POST', '/api/bandeja/codigo', {}, tm)).body;
    assert.match(codigo, /^fzc_/);
    assert.equal((await call('GET', '/api/bandeja/codigo', null, tm)).body.activo, true);
    const sub = await call('POST', '/api/bandeja/atajo', { base64: foto(9), tipo: 'image/jpeg' }, codigo);
    assert.equal(sub.status, 201); assert.equal(sub.body.ok, true);
    assert.equal((await call('GET', '/api/bandeja', null, tm)).body.items[0].origen, 'atajo');
    assert.equal((await call('POST', '/api/bandeja/atajo', { base64: foto(9), tipo: 'image/jpeg' }, 'fzc_falso_falso_falso_falso')).status, 401);
    assert.equal((await call('GET', '/api/auth/me', null, codigo)).status, 401, 'el código no abre la cuenta');
    // Crear uno nuevo anula el anterior
    const nuevo = (await call('POST', '/api/bandeja/codigo', {}, tm)).body.codigo;
    assert.equal((await call('POST', '/api/bandeja/atajo', { base64: foto(10), tipo: 'image/jpeg' }, codigo)).status, 401);
    assert.equal((await call('POST', '/api/bandeja/atajo', { base64: foto(10), tipo: 'image/jpeg' }, nuevo)).status, 201);
    await call('POST', '/api/bandeja/codigo', { anular: true }, tm);
    assert.equal((await call('POST', '/api/bandeja/atajo', { base64: foto(11), tipo: 'image/jpeg' }, nuevo)).status, 401);
  } finally { server.close(); }
});

test('WhatsApp: apagado sin variables; con ellas verifica la firma, reconoce el número y carga la receta del médico', async () => {
  const off = await montar();
  try { assert.equal((await off.call('GET', '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1')).status, 503); } finally { off.server.close(); }

  const enviados = [];
  const fetchWA = async (u, o = {}) => {
    if (u.endsWith('/messages')) { enviados.push(JSON.parse(o.body)); return new Response('{}'); }
    if (u.startsWith('https://lookaside.ejemplo/')) return new Response(new Uint8Array(Buffer.from(foto(u.split('/').pop()), 'base64')));
    if (u.includes('/media-ejemplo-')) return new Response(JSON.stringify({ url: `https://lookaside.ejemplo/${u.split('/').pop()}`, mime_type: 'image/jpeg' }));
    return new Response('{}', { status: 404 });
  };
  const env = { WHATSAPP_TOKEN: 'tok-ejemplo', WHATSAPP_VERIFY_TOKEN: 'verif-ejemplo', WHATSAPP_APP_SECRET: 'secreto-ejemplo', WHATSAPP_PHONE_ID: '123' };
  const { server, call, data } = await montar({ whatsappEnv: env, whatsappFetch: fetchWA });
  try {
    assert.equal((await call('GET', '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verif-ejemplo&hub.challenge=777')).body, 777);
    assert.equal((await call('GET', '/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=777')).status, 403);
    const msg = (from, id, media) => JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from, id, type: 'image', image: { id: media, mime_type: 'image/jpeg' } }] } }] }] });
    const firmar = (b) => ({ 'x-hub-signature-256': `sha256=${createHmac('sha256', env.WHATSAPP_APP_SECRET).update(b).digest('hex')}` });
    const b1 = msg('18095550101', 'wamid.1', 'media-ejemplo-1');
    assert.equal((await call('POST', '/api/whatsapp/webhook', b1, null, { 'x-hub-signature-256': 'sha256=mala' })).status, 401);
    const r1 = await call('POST', '/api/whatsapp/webhook', b1, null, firmar(b1));
    assert.equal(r1.status, 200); assert.equal(r1.body.cargadas, 1, 'médico: se carga de una vez');
    assert.equal((await data.list('recetas')).length, 1);
    assert.match(enviados.at(-1).text.body, /Receta recibida/);
    await call('POST', '/api/whatsapp/webhook', b1, null, firmar(b1)); // Meta reenvía el mismo mensaje
    assert.equal((await data.list('recetas')).length, 1, 'no se duplica');
    const b2 = msg('18295550202', 'wamid.2', 'media-ejemplo-2');
    assert.equal((await call('POST', '/api/whatsapp/webhook', b2, null, firmar(b2))).body.cargadas, 0, 'representante: queda en la bandeja');
    assert.match(enviados.at(-1).text.body, /Bandeja de recetas/);
    const b3 = msg('18495559999', 'wamid.3', 'media-ejemplo-3');
    await call('POST', '/api/whatsapp/webhook', b3, null, firmar(b3));
    assert.match(enviados.at(-1).text.body, /no está registrado/);
  } finally { server.close(); }
});

test('telefonoClave: el mismo número escrito de varias formas', () => {
  for (const t of ['18095550101', '+1 (809) 555-0101', '809-555-0101', '8095550101']) assert.equal(telefonoClave(t), '8095550101');
});
