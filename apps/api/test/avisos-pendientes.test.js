import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('"Para hoy" por perfil y avisos programados: resumen de la gestión, supervisores, cierre de aportes', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  // Lunes 7 de diciembre de 2026, 9:00 a. m. en Santo Domingo.
  let reloj = new Date('2026-12-07T13:00:00Z');
  const app = createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => reloj });
  const server = createServer(app).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const ph = await hashPassword('clave123456');
  const login = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
  try {
    const g = await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: ph, role: 'gerencia', sexo: 'F' });
    const sup = await store.createUser({ fullName: 'Sup Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor', sexo: 'M' });
    const rep = await store.createUser({ fullName: 'Rep Ejemplo', email: 'r@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador', sexo: 'F', supervisorId: sup.id });
    await data.insert('fotosPerfil', { usuarioId: rep.id, clave: 'x' });
    await data.insert('recetas', { cargadoPor: rep.id, promotoraId: rep.id, fecha: '2026-12-04', provincia: 'La Vega', municipio: 'La Vega', items: [], estado: 'pendiente' });
    await data.insert('vouchers', { registradoPor: rep.id, fecha: '2026-12-04', items: [{ medicamento: 'X', cantidad: 1, monto: 10 }], total: 10, estado: 'rechazado', corregible: true });
    const tr = await login('r@x.do'); const tg = await login('g@x.do');

    const mio = (await call('GET', '/api/mis-pendientes', null, tr)).body.items;
    assert.ok(mio.some((x) => x.texto === 'Recetas con datos por completar' && x.cantidad === 1 && x.ruta === 'misRecetas?faltan=1'));
    assert.ok(mio.some((x) => x.texto === 'Vouchers para corregir y reenviar' && x.ruta === 'misVouchers'));
    const ger = (await call('GET', '/api/mis-pendientes', null, tg)).body.items;
    assert.ok(ger.some((x) => x.tipo === 'revisar' && x.ruta === 'revisarRecetas' && x.cantidad === 1));

    // Configuración de aportes con un médico en el mensual de noviembre sin cerrar.
    await data.insert('aporteConfigs', { tipo: 'mensual', version: 1, config: { isrPct: 10, categorias: [{ id: 'C1', etiqueta: 'C1' }] } });
    const med = await data.insert('medicos', { nombre: 'Ejemplo Médico', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'La Vega', estado: 'validado' });
    await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'mensual', fechaAceptacion: '2026-11-01', fechaInicio: '2026-11-01', montoMensual: 5000, medicamentos: [] });

    const r1 = await app.recordatorios.revisar();
    const claves = r1.corrio.map(([k]) => k);
    assert.ok(claves.includes('resumen_gestion') && claves.includes('aviso_supervisores'), JSON.stringify(r1.corrio));
    assert.ok(!claves.includes('aviso_cierre_aportes'), 'el cierre se recuerda solo los días 1 a 5');
    const notis = async (id) => (await data.list('notificaciones', { usuarioId: id })).map((x) => x.titulo);
    assert.ok((await notis(g.id)).includes('Resumen de la semana'));
    assert.ok((await notis(sup.id)).some((t) => /Tu equipo tiene 1 cosa/.test(t)));
    // Una sola vez por día.
    assert.ok(!(await app.recordatorios.revisar()).corrio.some(([k]) => k === 'resumen_gestion'));
    // Día 2 del mes: recuerda cerrar noviembre (hay un médico sin cerrar).
    reloj = new Date('2026-12-02T13:00:00Z');
    assert.ok((await app.recordatorios.revisar()).corrio.some(([k, v]) => k === 'aviso_cierre_aportes' && v.pendientes === 1));
    assert.ok((await notis(g.id)).includes('Falta cerrar noviembre 2026 en los aportes'));
  } finally { server.close(); }
});
