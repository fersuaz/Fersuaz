import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { marco, cuadroSeguro, pieRedes, conMarca, errorFrase, MARCA_EXTRA, MARCA_EXTRA_TEXTO } from '../src/correo-marco.js';
import { correoCodigo } from '../src/verificacion-correo.js';
import { plantilla } from '../src/correo.js';

class CorreoPrueba { activo = true; enviados = []; async enviar(m) { this.enviados.push(m); return { enviado: true }; } }

test('marca: logo PNG del sitio, marcas para el cuadro seguro y las redes, sin otras empresas', () => {
  const h = marco({ sitio: 'https://fersuaz.net/', cuerpo: '<p>Hola</p>', pie: 'Pie <b>' });
  assert.match(h, /https:\/\/fersuaz\.net\/assets\/correo\/logo-blanco\.png/);
  assert.ok(h.includes(MARCA_EXTRA) && h.includes('<!--fz-redes-->'));
  assert.match(h, /Pie &lt;b&gt;/);
  const c = correoCodigo({ nombre: 'Ana', codigo: '012345', enlace: 'https://fersuaz.net/verificar?f=1&t=x', registro: true });
  assert.match(c.html, /Verifica tu correo en FERSUAZ\.NET/); assert.match(c.html, /Verificar mi correo/); assert.match(c.html, /Si no creaste la cuenta, ignora este mensaje/);
  assert.match(c.texto, /O verifica con un clic: https:\/\/fersuaz\.net\/verificar/); assert.ok(c.texto.includes(MARCA_EXTRA_TEXTO));
  assert.doesNotMatch(c.html + plantilla({ nombre: 'A', titulo: 'T', texto: 'x', sitio: 'https://fersuaz.net' }).html, /bill\s*supply/i);
});

test('marca: cuadro seguro con frase o invitación; redes solo con enlace https', () => {
  assert.match(cuadroSeguro({ frase: 'mango <café>', sitio: 'https://fersuaz.net' }).html, /mango &lt;café&gt;/);
  const inv = cuadroSeguro({ frase: null, sitio: 'https://fersuaz.net' });
  assert.match(inv.html, /Activa tus Correos seguros/); assert.match(inv.html, /panel\.html#cuenta/);
  const p = pieRedes({ redes: { instagram: 'https://instagram.com/ejemplo', youtube: '', facebook: 'javascript:alert(1)' }, sitio: 'https://fersuaz.net' });
  assert.match(p.html, /instagram\.png/); assert.doesNotMatch(p.html, /youtube\.png|facebook\.png|javascript/);
  assert.equal(pieRedes({ redes: {}, sitio: 'https://fersuaz.net' }).html, '');
  assert.equal(errorFrase('ab'), 'Escribe al menos 3 caracteres.'); assert.equal(errorFrase('mango con café'), null);
  assert.ok(errorFrase('<script>')); assert.ok(errorFrase('x'.repeat(41)));
});

test('marca: conMarca pone la frase de quien recibe; sin cuenta no hay cuadro; correos sin marca pasan igual', async () => {
  const base = new CorreoPrueba();
  const c = conMarca(base, { sitio: 'https://fersuaz.net', frasePara: async (e) => (e === 'ana@x.do' ? 'luna llena' : e === 'beto@x.do' ? null : undefined), redes: async () => ({ whatsapp: 'https://wa.me/18090000000' }) });
  const m = { asunto: 'A', html: marco({ sitio: 'https://fersuaz.net', cuerpo: 'x' }), texto: `Hola\n\n${MARCA_EXTRA_TEXTO}` };
  await c.enviar({ ...m, para: 'Ana@x.do' }); await c.enviar({ ...m, para: 'beto@x.do' }); await c.enviar({ ...m, para: 'nadie@x.do' }); await c.enviar({ para: 'z@x.do', asunto: 'B', texto: 'simple' });
  const [a, b, n, z] = base.enviados;
  assert.match(a.html, /luna llena/); assert.match(a.texto, /luna llena/); assert.match(a.html, /whatsapp\.png/);
  assert.match(b.html, /Activa tus Correos seguros/);
  assert.doesNotMatch(n.html, /Correos seguros|Correo seguro/); assert.ok(!n.html.includes(MARCA_EXTRA) && !n.texto.includes(MARCA_EXTRA_TEXTO));
  assert.equal(z.texto, 'simple');
  assert.equal(c.activo, true);
});

test('marca: botón del correo verifica la cuenta una vez; firma mala o vencida no sirve; frase en Mi cuenta', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles(); const correo = new CorreoPrueba();
  let reloj = new Date('2026-12-27T13:00:00Z');
  const server = createServer(createApp({ store, data, files, correo, sitio: 'https://fersuaz.net', sessionSecret: 'x'.repeat(40), now: () => reloj })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  try {
    await store.createUser({ fullName: 'Ana Ejemplo', email: 'ana@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'medico' });
    const t = (await call('POST', '/api/auth/login', { email: 'ana@x.do', password: 'clave123456' })).body.token;
    // Frase de Correos seguros
    assert.equal((await call('POST', '/api/auth/correo-seguro', { frase: 'a' }, t)).status, 422);
    assert.equal((await call('POST', '/api/auth/correo-seguro', { frase: '  luna   llena ' }, t)).body.frase, 'luna llena');
    assert.equal((await call('GET', '/api/auth/correo-seguro', null, t)).body.frase, 'luna llena');
    // Código con botón
    assert.equal((await call('POST', '/api/auth/verificar-correo/enviar', {}, t)).status, 200);
    const m = correo.enviados.at(-1);
    assert.match(m.html, /luna llena/);
    const link = new URL(m.texto.match(/O verifica con un clic: (\S+)/)[1]);
    const f = link.searchParams.get('f'); const firma = link.searchParams.get('t');
    assert.equal((await call('POST', '/api/auth/verificar-enlace', { f, t: firma.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) })).status, 410);
    assert.equal((await call('POST', '/api/auth/verificar-enlace', { f, t: firma, r: '1' })).status, 410); // firma de otro tipo
    const ok = await call('POST', '/api/auth/verificar-enlace', { f, t: firma });
    assert.equal(ok.status, 200); assert.equal(ok.body.verificado, true);
    assert.ok((await store.findUserByEmail('ana@x.do')).correoVerificadoEn);
    assert.match(correo.enviados.at(-1).asunto, /Bienvenido/);
    assert.equal((await call('POST', '/api/auth/verificar-enlace', { f, t: firma })).body.verificado, true); // repetir no daña
    // Registro: botón y luego seguir sin código
    reloj = new Date('2026-12-27T14:00:00Z');
    assert.equal((await call('POST', '/api/auth/registro/codigo', { email: 'nuevo@x.do', fullName: 'Nuevo Ejemplo' })).status, 200);
    const r = correo.enviados.at(-1); assert.doesNotMatch(r.html, /Correos seguros/);
    assert.equal((await call('POST', '/api/auth/registro/verificar', { email: 'nuevo@x.do', codigo: '' })).status, 422);
    const lr = new URL(r.texto.match(/O verifica con un clic: (\S+)/)[1]);
    assert.equal((await call('POST', '/api/auth/verificar-enlace', { f: lr.searchParams.get('f'), t: lr.searchParams.get('t'), r: '1' })).status, 200);
    assert.equal((await call('POST', '/api/auth/registro/verificar', { email: 'nuevo@x.do', codigo: '' })).body.verificado, true);
    // Vencido
    assert.equal((await call('POST', '/api/auth/registro/codigo', { email: 'otro@x.do', fullName: 'Otro' })).status, 200);
    const lo = new URL(correo.enviados.at(-1).texto.match(/O verifica con un clic: (\S+)/)[1]);
    reloj = new Date('2026-12-27T14:30:00Z');
    assert.equal((await call('POST', '/api/auth/verificar-enlace', { f: lo.searchParams.get('f'), t: lo.searchParams.get('t'), r: '1' })).status, 410);
  } finally { server.close(); }
});
