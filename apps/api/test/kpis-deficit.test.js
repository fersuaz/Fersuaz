import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agruparKpis, aplicarVendedor } from '../src/kpis.js';

const l = (tipo, provincia, municipio, monto, extra = {}) => ({ tipo, docId: `${tipo}-${provincia}-${municipio}-${monto}`, provincia, municipio, establecimientoId: 'e1', establecimiento: 'Ejemplo', medicoId: 'm1', medico: 'Dr. Ejemplo', cargadoPorId: 'u1', cargadoPor: 'Ejemplo', farmaciaId: null, farmacia: null, medicamentoId: 'x', medicamento: 'Ejemplo', cajas: 1, monto, ...extra });

test('déficit: solo cuando lo vendido en farmacias supera lo recetado', () => {
  const r = agruparKpis([l('receta', 'Duarte', 'San Francisco de Macorís', 1000), l('voucher', 'Duarte', 'San Francisco de Macorís', 400), l('voucher', 'Espaillat', 'Moca', 950)]);
  const p = Object.fromEntries(r.grupos.provincia.map((g) => [g.id, g.deficit]));
  assert.equal(p.Duarte, 0);
  assert.equal(p.Espaillat, 950);
  assert.equal(r.totales.deficit, 350); // 1350 vendido − 1000 recetado
});

test('vendido por el vendedor: por provincia y municipio, déficit y filas sin recetas', () => {
  const r = agruparKpis([l('receta', 'Monseñor Nouel', 'Bonao', 1000)]);
  const porLugar = new Map([['Monsenor Nouel|Bonao', 1500], ['Monseñor Nouel|', 200], ['Santiago|Tamboril', 300]]);
  aplicarVendedor(r, porLugar, {});
  const mn = r.grupos.provincia.find((g) => g.id === 'Monseñor Nouel');
  assert.equal(mn.ventaVendedor, 1700);
  assert.equal(mn.deficitVendedor, 700);
  const bonao = r.grupos.municipio.find((g) => g.nombre === 'Bonao');
  assert.equal(bonao.ventaVendedor, 1500);
  assert.equal(bonao.deficitVendedor, 500);
  const stgo = r.grupos.provincia.find((g) => g.nombre === 'Santiago');
  assert.equal(stgo.recetas, 0); assert.equal(stgo.deficitVendedor, 300);
  assert.ok(r.grupos.municipio.some((g) => g.nombre === 'Tamboril' && g.detalle === 'Santiago'));
  assert.equal(r.totales.ventaVendedor, 2000);
  assert.equal(r.totales.deficitVendedor, 1000);
});

test('vendido por el vendedor: respeta el filtro de provincia y no aplica con filtro de médico', () => {
  const porLugar = new Map([['Duarte|San Francisco de Macorís', 500], ['Santiago|Tamboril', 300]]);
  const a = aplicarVendedor(agruparKpis([l('receta', 'Duarte', 'San Francisco de Macorís', 100)], { provincia: 'Duarte' }), porLugar, { provincia: 'Duarte' });
  assert.equal(a.totales.ventaVendedor, 500);
  assert.ok(!a.grupos.provincia.some((g) => g.nombre === 'Santiago'));
  const b = aplicarVendedor(agruparKpis([l('receta', 'Duarte', 'San Francisco de Macorís', 100)], { medicoId: 'm1' }), porLugar, { medicoId: 'm1' });
  assert.equal(b.totales.ventaVendedor, null);
});
