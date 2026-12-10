import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { tramosDelDia } from '../src/plan-ruta.js';

test('km por tramo: salida, entre mañana y tarde, regreso; duerme fuera sin regreso; suma = km del día', () => {
  const t = [{ km: 42 }, { km: 18.5 }, { km: 40 }];
  assert.deepEqual(tramosDelDia(t), { desde: 'casa', desdeMunicipio: null, salida: 42, entre: 18.5, regreso: 40, hotel: null });
  assert.deepEqual(tramosDelDia(t, { desdeHotel: 'La Vega', duerme: true, hotel: 'Bonao' }), { desde: 'hotel', desdeMunicipio: 'La Vega', salida: 42, entre: 18.5, regreso: null, hotel: 'Bonao' });
  // Mañana y tarde en el mismo municipio: una sola parada, 0 km entre ellas.
  assert.deepEqual(tramosDelDia([{ km: 30 }, { km: 31 }]), { desde: 'casa', desdeMunicipio: null, salida: 30, entre: 0, regreso: 31, hotel: null });
  // Con una parada extra, "entre" suma los tramos del medio.
  assert.equal(tramosDelDia([{ km: 10 }, { km: 5 }, { km: 7 }, { km: 12 }]).entre, 12);
  assert.equal(tramosDelDia([]), null);
});

test('el plan guarda los km por tramo y la ficha los recibe; el día siguiente sale del hotel', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  // Mapa de ejemplo: cada tramo mide 10 km por parada más 200 km para volver desde Barahona (duerme fuera).
  const lejos = new Set(['Barahona']);
  const mapas = { activo: true, async ruta(o, ps) {
    const pts = [o, ...ps, o];
    const tramos = pts.slice(1).map((p, i) => ({ km: lejos.has(p.provincia) || lejos.has(pts[i].provincia) ? 200 : 10, minutos: 20 }));
    return { km: tramos.reduce((s, t) => s + t.km, 0), minutos: 60, tramos, orden: ps.map((_, i) => i) };
  } };
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), mapas, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const adm = await mk('adm', 'administrador'); const rep = await mk('rep', 'representante', { position: 'Visitador' });
    await data.insert('perfiles', { representanteId: rep.u.id, residencia: { provincia: 'San Cristóbal', municipio: 'San Cristóbal' }, vehiculo: { propiedad: 'empresa', combustible: 'gasolina_premium', rendimiento: 40 }, tarifaAlimentacion: 500 });
    await data.insert('precios', { combustible: 'gasolina_premium', precioGalon: 300, vigenteDesde: '2026-01-01' });
    const T = (municipio, provincia) => ({ texto: municipio, municipio, provincia });
    const dias = [
      { fecha: '2026-11-02', semana: 1, dow: 1, seTrabaja: true, am: T('Baní', 'Peravia'), pm: T('Nizao', 'Peravia') },
      { fecha: '2026-11-03', semana: 1, dow: 2, seTrabaja: true, am: T('Azua', 'Azua'), pm: T('Barahona', 'Barahona') },
      { fecha: '2026-11-04', semana: 1, dow: 3, seTrabaja: true, am: T('Barahona', 'Barahona'), pm: T('Barahona', 'Barahona') },
    ];
    const g = await call('POST', '/api/planes-ruta', { representanteId: rep.u.id, mes: '2026-11', dias }, adm.t);
    assert.equal(g.status, 200, JSON.stringify(g.body).slice(0, 600));
    const [lun, mar, mie] = g.body.item.dias.filter((d) => d.seTrabaja && d.semana === 1 && !d.repiteDe);
    assert.deepEqual(lun.tramosKm, { desde: 'casa', desdeMunicipio: null, salida: 10, entre: 10, regreso: 10, hotel: null });
    assert.equal(lun.km, 30, 'suma de los tramos');
    assert.equal(mar.duermeFuera, true);
    assert.deepEqual([mar.tramosKm.salida, mar.tramosKm.entre, mar.tramosKm.regreso, mar.tramosKm.hotel], [10, 200, null, mar.pm.municipio]);
    assert.equal(mar.km, 210);
    assert.deepEqual([mie.tramosKm.desde, mie.tramosKm.desdeMunicipio, mie.tramosKm.entre], ['hotel', mar.pm.municipio, 0]);
    // Plan guardado antes (sin tramos): al abrirlo se completan, sin cambiar los km.
    const p = (await data.list('planesRuta'))[0];
    await data.update('planesRuta', p.id, { dias: p.dias.map(({ tramosKm, ...d }) => d) });
    const v = await call('GET', `/api/planes-ruta/${p.id}?mes=2026-11`, null, adm.t);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    const lun2 = (v.body.item ?? v.body).dias.find((d) => d.seTrabaja && d.semana === 1 && d.dow === 1 && !d.repiteDe);
    assert.equal(lun2.tramosKm?.salida, 10); assert.equal(lun2.km, 30);
  } finally { server.close(); }
});

test('mantenimiento vigente: el del mes o el último asignado antes', async () => {
  const { mantenimientoVigente } = await import('../src/plan-ruta.js');
  const filas = [{ mes: '2026-11', monto: 2500 }, { mes: '2027-03', monto: 3000 }, { mes: '2027-06', monto: 0 }];
  assert.equal(mantenimientoVigente(filas, '2026-10'), null);
  assert.equal(mantenimientoVigente(filas, '2027-01').monto, 2500);
  assert.equal(mantenimientoVigente(filas, '2027-03').monto, 3000);
  assert.equal(mantenimientoVigente(filas, '2027-08').monto, 0);
});
