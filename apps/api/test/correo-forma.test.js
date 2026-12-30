import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { errorCorreo, formaCorreo, limpiarCorreo, sugerirCorreo } from '../src/correo-forma.js';
import * as web from '../../web/js/correo-forma.js';

test('API y web usan exactamente las mismas reglas de correo', () => {
  const api = readFileSync(new URL('../src/correo-forma.js', import.meta.url), 'utf8');
  const w = readFileSync(new URL('../../web/js/correo-forma.js', import.meta.url), 'utf8');
  assert.equal(w, api, 'copia apps/api/src/correo-forma.js en apps/web/js/correo-forma.js');
  for (const c of ['ejemplo@gmial.com', 'ejemplo@gmail.com', 'x@empresa.con']) assert.equal(web.errorCorreo(c), errorCorreo(c));
});

test('errores típicos: se detectan y se sugiere la corrección', () => {
  const casos = {
    'ejemplo@gmial.com': 'ejemplo@gmail.com', 'ejemplo@gmail.con': 'ejemplo@gmail.com', 'ejemplo@gamil.com': 'ejemplo@gmail.com',
    'ejemplo@gmail.co': 'ejemplo@gmail.com', 'ejemplo@gmailcom': 'ejemplo@gmail.com', 'ejemplo@hotmial.com': 'ejemplo@hotmail.com',
    'ejemplo@hotmal.com': 'ejemplo@hotmail.com', 'ejemplo@outlok.com': 'ejemplo@outlook.com', 'ejemplo@yaho.com': 'ejemplo@yahoo.com',
    'ejemplo@icloud.co': 'ejemplo@icloud.com', 'ejemplo@fersuaz.nte': 'ejemplo@fersuaz.net', 'ejemplo@empresa-ejemplo.con': 'ejemplo@empresa-ejemplo.com',
  };
  for (const [mal, bien] of Object.entries(casos)) {
    assert.equal(sugerirCorreo(mal), bien, mal);
    assert.match(errorCorreo(mal), new RegExp(`quisiste decir ${bien.replace(/\./g, '\\.')}`), mal);
  }
});

test('correos reales que se parecen a otros no se tocan', () => {
  for (const c of ['ejemplo@gmail.com', 'ejemplo@hotmail.es', 'ejemplo@yahoo.com.do', 'ejemplo@mail.com', 'ejemplo@me.com', 'ejemplo@gmx.com', 'ejemplo@aol.com',
    'ejemplo@live.com', 'ejemplo@claro.net.do', 'ejemplo@empresa-ejemplo.com.do', 'ejemplo@universidad-ejemplo.edu.do', 'ejemplo@con.edu.do', '']) {
    assert.equal(errorCorreo(c), null, c);
  }
});

test('forma: sin @, con espacios, acentos o puntos dobles no pasa', () => {
  for (const c of ['ejemplo', 'ejemplo@', '@gmail.com', 'ejem plo@gmail.com', 'josé@gmail.com', 'ejemplo..x@gmail.com', 'ejemplo.@gmail.com', 'ejemplo@gmail', 'ejemplo@-x.com']) {
    assert.equal(formaCorreo(c), false, c); assert.ok(errorCorreo(c), c);
  }
});

test('limpiarCorreo arregla lo seguro al salir del campo', () => {
  assert.equal(limpiarCorreo('  Ejemplo Prueba@Gmail,com. '), 'ejemploprueba@gmail.com');
  assert.equal(limpiarCorreo('mailto:Ejemplo@@gmail..com'), 'ejemplo@gmail.com');
  assert.equal(limpiarCorreo(''), '');
});
