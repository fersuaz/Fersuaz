import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PgData } from '../src/data.js';
import { PostgresStore } from '../src/store.js';
import { hashPassword } from '../src/security.js';

const URL = process.env.TEST_DATABASE_URL;
test('catálogos en memoria: dos servidores ven al instante lo que el otro cambia', { skip: !URL && 'sin TEST_DATABASE_URL' }, async () => {
  const store = await PostgresStore.connect(URL);
  const a = new PgData(store.pool); const b = new PgData(store.pool); // como dos servidores
  try {
    const n0 = (await a.list('farmacias')).length;
    const f = await b.insert('farmacias', { nombre: 'Farmacia Ejemplo Memoria', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'pendiente', fuente: 'manual' });
    assert.equal((await a.list('farmacias')).length, n0 + 1, 've lo que creó el otro');
    await b.update('farmacias', f.id, { estado: 'validada' });
    assert.equal((await a.list('farmacias')).find((x) => x.id === f.id).estado, 'validada', 've lo que cambió el otro');
    const copia = await a.list('farmacias'); copia.find((x) => x.id === f.id).nombre = 'cambiado en una copia';
    assert.equal((await a.list('farmacias')).find((x) => x.id === f.id).nombre, 'Farmacia Ejemplo Memoria', 'cada lectura es una copia');
    await b.remove('farmacias', f.id);
    assert.equal((await a.list('farmacias')).length, n0, 've lo que borró el otro');
    // Usuarios
    const s2 = await PostgresStore.connect(URL);
    const u0 = (await store.listUsers()).length;
    const u = await s2.createUser({ fullName: 'Usuario Ejemplo Memoria', email: `mem${Date.now()}@ejemplo.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'finanzas' });
    assert.equal((await store.listUsers()).length, u0 + 1);
    await s2.updateUser(u.id, { status: 'inactivo' });
    assert.equal((await store.listUsers()).find((x) => x.id === u.id).status, 'inactivo');
    await s2.pool.end();
  } finally { await store.pool.end(); }
});
