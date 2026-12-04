import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

const NOW = () => new Date('2026-11-20T16:00:00Z');

test('al subir, medicamento, médico y establecimiento son opcionales; la revisión los corrige y solo los medicamentos son obligatorios para aprobar', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: NOW })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const tok = {}; const ids = {};
  const usuario = async (k, props) => {
    ids[k] = (await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), ...props })).id;
    tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
  };
  try {
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'validada', fuente: 'manual' });
    await usuario('dep', { role: 'dependiente', farmaciaId: far.id });
    await usuario('pro', { role: 'representante', position: 'Promotora' });
    await usuario('sup', { role: 'supervisor' });
    await usuario('ger', { role: 'gerencia' });
    await data.insert('zonas', { representanteId: ids.pro, provincias: ['Espaillat'], municipios: {} });
    const bueno = await data.insert('medicamentos', { nombre: 'Acetafer Ejemplo', presentacion: 'C/100', precio: 1500, activo: true });
    const malo = await data.insert('medicamentos', { nombre: 'Otro Ejemplo', precio: 300, activo: true });
    const hosp = await data.insert('establecimientos', { tipo: 'hospital', nombre: 'Hospital Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'manual' });
    const baja = await data.insert('establecimientos', { tipo: 'clinica', nombre: 'Clínica Cerrada Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'inactivo', fuente: 'manual' });
    const doc = await data.insert('medicos', { nombre: 'Dra. Ejemplo', especialidad: 'Pediatría', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'manual' });
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `f-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, 9, n]).toString('base64') });

    // Voucher: la dependiente se equivoca de medicamento y no pone médico ni establecimiento
    const v = (await call('POST', '/api/vouchers', { fecha: '2026-11-19', foto: jpg(1), items: [{ medicamentoId: malo.id, cantidad: 1, precio: 300 }] }, tok.dep)).body.item;
    assert.equal(v.estado, 'pendiente');
    // Médico y establecimiento no son obligatorios para aprobar: otro voucher con solo medicamentos se aprueba.
    const v2 = (await call('POST', '/api/vouchers', { fecha: '2026-11-18', foto: jpg(97), items: [{ medicamentoId: bueno.id, cantidad: 1, precio: 300 }] }, tok.dep)).body.item;
    const si = await call('POST', `/api/vouchers/${v2.id}/aprobar`, {}, tok.sup);
    assert.equal(si.status, 200, JSON.stringify(si.body));
    assert.equal((await call('POST', `/api/vouchers/${v.id}/completar`, { medicoId: doc.id }, tok.dep)).status, 403);
    assert.equal((await call('POST', `/api/vouchers/${v.id}/completar`, { establecimientoId: baja.id }, tok.sup)).status, 422, 'establecimiento inactivo');
    assert.equal((await call('POST', `/api/vouchers/${v.id}/completar`, {}, tok.sup)).status, 422, 'nada que cambiar');
    // Cambiar el medicamento sin rechazar: el total se recalcula
    const c = await call('POST', `/api/vouchers/${v.id}/completar`, { items: [{ medicamentoId: bueno.id, cantidad: 1, precio: 1500 }], medicoId: doc.id, establecimientoId: hosp.id }, tok.sup);
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.deepEqual([c.body.item.items[0].medicamento, c.body.item.total, c.body.item.medico, c.body.item.establecimientoId], ['Acetafer Ejemplo', 1500, 'Dra. Ejemplo, Pediatría', hosp.id]);
    const lista = (await call('GET', '/api/vouchers?estado=pendiente', null, tok.ger)).body.items;
    assert.equal(lista[0].establecimiento, 'Hospital Ejemplo');
    // Solo con el médico: lo demás no cambia
    const solo = await call('POST', `/api/vouchers/${v.id}/completar`, { medicoId: doc.id }, tok.ger);
    assert.equal(solo.body.item.total, 1500);
    assert.ok(store.audit.some((a) => a.action === 'voucher_corregido_en_revision' && a.before.items[0].startsWith('Otro Ejemplo')));
    assert.equal((await call('POST', `/api/vouchers/${v.id}/aprobar`, {}, tok.sup)).status, 200);
    assert.equal((await call('POST', `/api/vouchers/${v.id}/completar`, { medicoId: doc.id }, tok.sup)).status, 409, 'aprobado ya no se cambia');

    // Receta de promotora: solo la foto, sin médico, sin medicamentos y sin establecimiento
    const op = (await call('POST', '/api/operativos', { provincia: 'Espaillat', municipio: 'Moca', centro: 'Hospital Ejemplo' }, tok.pro)).body.item;
    const r = await call('POST', '/api/recetas', { operativoId: op.id, adjunto: jpg(2), paciente: { telefono: '8095550101', nombre: 'Paciente Ejemplo' } }, tok.pro);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const rid = r.body.receta.id;
    assert.match((await call('POST', `/api/recetas/${rid}/aprobar`, {}, tok.ger)).body.error, /pon los medicamentos \(/, 'solo los medicamentos son obligatorios');
    const rc = await call('POST', `/api/recetas/${rid}/completar`, { items: [{ medicamentoId: bueno.id, unidades: 1 }], medicoId: doc.id, establecimientoId: hosp.id }, tok.ger);
    assert.equal(rc.status, 200, JSON.stringify(rc.body));
    const rl = (await call('GET', '/api/recetas?estado=pendiente', null, tok.ger)).body.items.find((x) => x.id === rid);
    assert.deepEqual([rl.medico, rl.lugar], ['Dra. Ejemplo', 'Hospital Ejemplo']);
    assert.equal((await call('POST', `/api/recetas/${rid}/aprobar`, {}, tok.ger)).status, 200);
    // Quien la cargó completa después el médico y el establecimiento, aunque ya esté aprobada; nada más.
    assert.equal((await call('POST', `/api/recetas/${rid}/completar`, { items: [{ medicamentoId: bueno.id, unidades: 3 }] }, tok.pro)).status, 403);
    const propia = await call('POST', `/api/recetas/${rid}/completar`, { medicoId: null, establecimientoId: hosp.id }, tok.pro);
    assert.equal(propia.status, 200, JSON.stringify(propia.body));
    assert.equal(propia.body.item.establecimientoId, hosp.id);
  } finally { server.close(); }
});
