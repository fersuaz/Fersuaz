import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryData } from '../src/data.js';
import { gruposMedicosRepetidos, createMedicosDup } from '../src/medicos-dup.js';

test('médicos repetidos: mismo nombre en otro orden, nombre incompleto y otra provincia', () => {
  const g = gruposMedicosRepetidos([
    { id: 'a', nombre: 'Dra. Ejemplo Ana Prueba', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado' },
    { id: 'b', nombre: 'PRUEBA EJEMPLO ANA', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado' },
    { id: 'c', nombre: 'Ejemplo Luis', provincia: 'Santiago', municipio: 'Santiago', estado: 'validado' },
    { id: 'd', nombre: 'Ejemplo Luis Uno', provincia: 'Santiago', municipio: 'Santiago', estado: 'validado' },
    { id: 'e', nombre: 'Ejemplo Rosa', provincia: 'Azua', municipio: 'Azua', estado: 'validado' },
    { id: 'f', nombre: 'Rosa Ejemplo', provincia: 'Peravia', municipio: 'Baní', estado: 'validado' },
    { id: 'g', nombre: 'Ejemplo Inactivo', provincia: 'Azua', municipio: 'Azua', estado: 'inactivo' },
    { id: 'h', nombre: 'Inactivo Ejemplo', provincia: 'Azua', municipio: 'Azua', estado: 'validado' },
  ]);
  const por = (id) => g.find((x) => x.items.some((m) => m.id === id));
  assert.equal(g.length, 3);
  assert.equal(por('a').exacto, true);
  assert.equal(por('c').exacto, false); assert.match(por('c').motivo, /incompleto/);
  assert.equal(por('e').exacto, false); assert.match(por('e').motivo, /otra provincia/);
  assert.equal(por('h'), undefined, 'los inactivos no cuentan');
});

test('unir médicos: recetas, vouchers, aportes, cuenta y cartera pasan al conservado; el repetido queda inactivo', async () => {
  const data = new MemoryData(); const auditoria = [];
  const dup = createMedicosDup({ data, audit: async (e) => { auditoria.push(e); } });
  const ger = { id: 'g1', role: 'gerencia' };
  const a = await data.insert('medicos', { nombre: 'Ejemplo Ana Prueba', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual' });
  const b = await data.insert('medicos', { nombre: 'PRUEBA EJEMPLO ANA', especialidad: 'Por confirmar', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'portal-anterior', telefono: '8095550000' });
  await data.insert('aporteParticipaciones', { medicoId: a.id, tipo: 'anual', medicamentos: [] });
  await data.insert('aporteParticipaciones', { medicoId: b.id, tipo: 'mensual', medicamentos: [] });
  await data.insert('recetas', { medicoId: b.id, fecha: '2026-11-02', items: [], estado: 'aprobada' });
  await data.insert('vouchers', { medicoId: b.id, medico: 'PRUEBA EJEMPLO ANA', fecha: '2026-11-02', items: [], total: 10, estado: 'aprobado' });
  await data.insert('cuentasBanco', { medicoId: b.id, banco: 'popular', tipo: 'ahorro', numero: '1234567', titular: 'Ejemplo' });
  const z = await data.insert('zonas', { representanteId: 'r1', provincias: [], municipios: {}, cartera: { medicos: [{ medicoId: a.id }, { medicoId: b.id }] } });
  await assert.rejects(dup.listar({ id: 's', role: 'supervisor' }), (e) => e.status === 403);
  const { grupos } = await dup.listar(ger);
  assert.equal(grupos.length, 1); assert.equal(grupos[0].conservar, b.id, 'sugiere el de más historial'); // la gerencia puede elegir el otro
  const r = await dup.unir(ger, { conservar: a.id, quitar: [b.id] });
  assert.equal(r.unidos, 1);
  assert.deepEqual([(await data.list('recetas', { medicoId: a.id })).length, (await data.list('vouchers', { medicoId: a.id })).length, (await data.list('aporteParticipaciones', { medicoId: a.id })).length, (await data.list('cuentasBanco', { medicoId: a.id })).length], [1, 1, 2, 1]);
  assert.equal((await data.list('vouchers', { medicoId: a.id }))[0].medico, 'Ejemplo Ana Prueba, Pediatría');
  assert.deepEqual((await data.get('zonas', z.id)).cartera.medicos.map((m) => m.medicoId), [a.id]);
  assert.equal((await data.get('medicos', b.id)).estado, 'inactivo');
  assert.equal((await data.get('medicos', a.id)).telefono, '8095550000', 'el dato que faltaba pasa al conservado');
  assert.ok(auditoria.some((x) => x.action === 'medicos_unidos'));
  assert.equal((await dup.listar(ger)).grupos.length, 0);
});

test('unir médicos: el mismo tipo de aporte en los dos no se une solo', async () => {
  const data = new MemoryData();
  const dup = createMedicosDup({ data });
  const ger = { id: 'g1', role: 'administrador' };
  const a = await data.insert('medicos', { nombre: 'Ejemplo Ana Prueba', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado' });
  const b = await data.insert('medicos', { nombre: 'Prueba Ejemplo Ana', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado' });
  await data.insert('aporteParticipaciones', { medicoId: a.id, tipo: 'mensual', medicamentos: [] });
  await data.insert('aporteParticipaciones', { medicoId: b.id, tipo: 'mensual', medicamentos: [] });
  await assert.rejects(dup.unir(ger, { conservar: a.id, quitar: [b.id] }), (e) => e.status === 409 && /aporte mensual/.test(e.message));
  const auto = await dup.unir(ger, { auto: true });
  assert.deepEqual([auto.unidos, auto.saltados.length], [0, 1]);
  assert.equal((await data.get('medicos', b.id)).estado, 'validado', 'no se tocó');
});

test('"No son la misma persona": el grupo deja de salir como repetido y no se borra nada', async () => {
  const { gruposMedicosRepetidos: g, createMedicosDup } = await import('../src/medicos-dup.js');
  const { MemoryData } = await import('../src/data.js');
  const data = new MemoryData();
  const a = await data.insert('medicos', { nombre: 'Andhy Nathaly Trinidad', especialidad: 'Ginecología', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado' });
  const b = await data.insert('medicos', { nombre: 'TRINIDAD ANDHY NATHALY', especialidad: 'Ginecología', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado' });
  assert.equal(g(await data.list('medicos')).length, 1);
  const dup = createMedicosDup({ data });
  await assert.rejects(dup.separar({ role: 'supervisor' }, { ids: [a.id, b.id] }), /administración o la gerencia/);
  await assert.rejects(dup.separar({ role: 'administrador', id: 'x' }, { ids: [a.id] }), /grupo/);
  assert.deepEqual(await dup.separar({ role: 'administrador', id: 'x' }, { ids: [a.id, b.id] }), { separados: 2 });
  const meds = await data.list('medicos');
  assert.equal(g(meds).length, 0, 'ya no sale como repetido');
  assert.deepEqual(meds.map((m) => m.estado), ['validado', 'validado'], 'ninguno se borra ni se inactiva');
});

test('unir médicos con el mismo tipo de aporte: avisa y, si el del repetido está vacío, lo cierra al pedirlo', async () => {
  const data = new MemoryData();
  const dup = createMedicosDup({ data });
  const ger = { id: 'g1', role: 'gerencia' };
  const a = await data.insert('medicos', { nombre: 'Ejemplo Rafael Prueba', especialidad: 'Pediatría', provincia: 'Santiago', municipio: 'Santiago', estado: 'validado' });
  const b = await data.insert('medicos', { nombre: 'PRUEBA EJEMPLO RAFAEL', especialidad: 'Pediatría', provincia: 'Santiago', municipio: 'Santiago', estado: 'validado' });
  await data.insert('aporteParticipaciones', { medicoId: a.id, tipo: 'anual' });
  const pb = await data.insert('aporteParticipaciones', { medicoId: b.id, tipo: 'anual' });
  await assert.rejects(dup.unir(ger, { conservar: a.id, quitar: [b.id] }), (e) => e.status === 409 && e.fields.motivo === 'aporte_doble' && e.fields.vacio === true);
  const r = await dup.unir(ger, { conservar: a.id, quitar: [b.id], cerrarVacias: true });
  assert.equal(r.unidos, 1);
  assert.equal((await data.get('medicos', b.id)).estado, 'inactivo');
  assert.equal((await data.get('aporteParticipaciones', pb.id)).estadoManual, 'cerrado');
  // Con meses o pagos no se cierra solo.
  const c = await data.insert('medicos', { nombre: 'Ejemplo Luisa Prueba', especialidad: 'Pediatría', provincia: 'Santiago', municipio: 'Santiago', estado: 'validado' });
  const d = await data.insert('medicos', { nombre: 'PRUEBA EJEMPLO LUISA', especialidad: 'Pediatría', provincia: 'Santiago', municipio: 'Santiago', estado: 'validado' });
  await data.insert('aporteParticipaciones', { medicoId: c.id, tipo: 'mensual' });
  const pd = await data.insert('aporteParticipaciones', { medicoId: d.id, tipo: 'mensual' });
  await data.insert('aportePagos', { participacionId: pd.id, monto: 100 });
  await assert.rejects(dup.unir(ger, { conservar: c.id, quitar: [d.id], cerrarVacias: true }), (e) => e.status === 409 && e.fields.vacio === false);
});
