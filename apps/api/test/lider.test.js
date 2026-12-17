import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearLider } from '../src/lider.js';

// Simula dos servidores contra un mismo Postgres: el candado lo tiene uno solo; si ese se cae, lo toma el otro.
function postgresFalso() {
  let dueño = null;
  return {
    connect: async () => {
      const c = { vivo: true, query: async (sql) => {
        if (!c.vivo) throw new Error('conexión cerrada');
        if (/pg_try_advisory_lock/.test(sql)) { if (dueño === null || dueño === c) { dueño = c; return { rows: [{ ok: true }] }; } return { rows: [{ ok: false }] }; }
        return { rows: [{ '?column?': 1 }] };
      }, release: (cerrar) => { if (cerrar || dueño !== c) { if (dueño === c) dueño = null; c.vivo = false; } }, on() {} };
      return c;
    },
    caer: () => { dueño.vivo = false; dueño = null; },
  };
}

test('tareas automáticas: con dos servidores las corre uno solo; si se cae, las toma el otro', async () => {
  const pg = postgresFalso(); const silencio = { log() {}, error() {} };
  const a = crearLider(pg, { log: silencio }); const b = crearLider(pg, { log: silencio });
  assert.equal(await a(), true); assert.equal(await b(), false);
  assert.equal(await a(), true, 'sigue siendo el líder'); assert.equal(await b(), false);
  pg.caer(); // el servidor A se cae: su conexión se cierra y el candado queda libre
  assert.equal(await b(), true, 'el otro toma las tareas');
  assert.equal(await a(), false, 'nunca hay dos líderes a la vez');
  assert.equal(await crearLider(null)(), true, 'sin base de datos (desarrollo): siempre');
});
