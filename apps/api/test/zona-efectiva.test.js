import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zonaEfectiva } from '../src/territorio.js';
import { DIVISION } from '../src/datos/division-territorial.js';

test('zona efectiva: "toda la provincia" sin los municipios que cubre otro de la misma posición', () => {
  // Ejemplo: Sánchez Ramírez completa, pero otro vendedor cubre Cotuí y Fantino.
  const z = zonaEfectiva({ provincias: ['Sánchez Ramírez', 'Monseñor Nouel'], municipios: {} }, [{ provincias: ['Sánchez Ramírez'], municipios: { 'Sánchez Ramírez': ['Cotuí', 'Fantino'] } }]);
  assert.deepEqual(z.municipios['Sánchez Ramírez'], DIVISION['Sánchez Ramírez'].filter((m) => !['Cotuí', 'Fantino'].includes(m)));
  assert.ok(!z.municipios['Monseñor Nouel'], 'la otra provincia sigue completa');
  assert.ok(z.provincias.includes('Monseñor Nouel'));
});
test('zona efectiva: municipios elegidos se respetan; si no queda ninguno libre, la provincia sale', () => {
  const ms = DIVISION['Sánchez Ramírez'];
  const z = zonaEfectiva({ provincias: ['Sánchez Ramírez', 'La Vega'], municipios: { 'La Vega': ['Jarabacoa'] } }, [{ provincias: ['Sánchez Ramírez'], municipios: { 'Sánchez Ramírez': ms } }]);
  assert.deepEqual(z.provincias, ['La Vega']); assert.deepEqual(z.municipios['La Vega'], ['Jarabacoa']);
  assert.equal(zonaEfectiva(null), null);
});
