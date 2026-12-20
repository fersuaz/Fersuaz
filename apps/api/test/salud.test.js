import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryData } from '../src/data.js';
import { createSalud, rutaSinIds } from '../src/salud.js';

test('rutas sin ids: no quedan datos personales ni ids en la tabla', () => {
  assert.equal(rutaSinIds('/api/vouchers/3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90/aprobar?x=1'), '/api/vouchers/:id/aprobar');
  assert.equal(rutaSinIds('/api/recetas/123'), '/api/recetas/:id');
  assert.equal(rutaSinIds('/api/finanzas/reporte'), '/api/finanzas/reporte');
});

test('salud: guarda lentas y errores (no 503 ni lo normal), una vez por minuto; avisa solo si pasa del umbral', async () => {
  const data = new MemoryData(); let reloj = new Date('2026-12-19T15:00:00Z');
  data.tamanoBase = async () => 2 * 1024 ** 3;
  const s = createSalud({ data, ahora: () => reloj, limiteBaseGB: 10, instancia: 'ejemplo' });
  const espera = () => new Promise((r) => setTimeout(r, 5));
  s.registrar({ metodo: 'GET', url: '/api/inicio', estado: 200, ms: 300 });
  s.registrar({ metodo: 'GET', url: '/api/google/lugares', estado: 503, ms: 100 });
  s.registrar({ metodo: 'GET', url: '/panel.html', estado: 500, ms: 100 });
  s.registrar({ metodo: 'GET', url: '/api/finanzas/reporte', estado: 200, ms: 4200 });
  s.registrar({ metodo: 'GET', url: '/api/finanzas/reporte', estado: 200, ms: 5000 }); // mismo minuto: no se repite
  await espera();
  assert.equal((await data.list('saludEventos')).length, 1);
  // 12 lentas (una por minuto) y 5 errores ayer.
  for (let i = 0; i < 12; i++) { reloj = new Date(Date.parse('2026-12-19T16:00:00Z') + i * 61e3); s.registrar({ metodo: 'GET', url: '/api/tareas', estado: 200, ms: 3500 + i }); }
  for (let i = 0; i < 5; i++) { reloj = new Date(Date.parse('2026-12-19T17:00:00Z') + i * 61e3); s.registrar({ metodo: 'POST', url: `/api/vouchers/${'a'.repeat(32)}/aprobar`, estado: 500, ms: 50 }); }
  await espera();
  const avisos = [];
  const r = await s.revisarDiario('2026-12-20', async (roles, m, o) => avisos.push([roles, m, o]));
  assert.deepEqual(r, { lentas: 13, errores: 5, usoBase: 20, aviso: true });
  assert.deepEqual(avisos[0][0], ['administrador']); assert.equal(avisos[0][2].conCorreo, true);
  assert.match(avisos[0][1].texto, /13 pantallas tardaron más de 3 segundos/); assert.match(avisos[0][1].texto, /GET \/api\/tareas \(12 veces/);
  assert.match(avisos[0][1].texto, /POST \/api\/vouchers\/:id\/aprobar \(5 veces\)/);
  assert.doesNotMatch(avisos[0][1].texto, /base de datos/, 'la base al 20 % no avisa');
  // Un día tranquilo con la base al 85 %: avisa solo por la base.
  data.tamanoBase = async () => 8.5 * 1024 ** 3; avisos.length = 0;
  const r2 = await s.revisarDiario('2026-12-22', async (roles, m) => avisos.push([roles, m]));
  assert.equal(r2.aviso, true); assert.match(avisos[0][1].texto, /usa 8\.5 GB de 10 GB \(85 %\)/);
  // Pasados 30 días se borran los eventos viejos.
  await s.revisarDiario('2027-01-25', async () => {});
  assert.equal((await data.list('saludEventos')).length, 0);
});
