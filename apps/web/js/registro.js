// Registro por tipo de usuario. La validación aquí ayuda al usuario;
// la que manda es la del servidor (apps/api/src/validation.js).
import { apiBase } from './api.js';
import { activarTelefono, correoValido, sugerirCorreo } from './campos.js';

const form = document.getElementById('registro');
const statusEl = document.getElementById('status');
const submit = document.getElementById('submit');
const FIELDS = ['role', 'cargo', 'fullName', 'sexo', 'email', 'codigoCorreo', 'phone', 'position', 'farmaciaId', 'pharmacy', 'province', 'municipio', 'especialidad', 'zona', 'lugares', 'aporteTipo', 'password', 'acceptsPrivacy'];

// Preselección desde ?rol=
// La página pública es para médicos, dependientes y encargados. Representante solo con ?rol=representante (pre-registro).
const preset = new URLSearchParams(location.search).get('rol');
if (preset === 'representante') document.getElementById('rol-representante').hidden = false;
const presetInput = preset === 'encargado' ? form.querySelector('input[name="role"][data-cargo="Encargado"]')
  : preset && form.querySelector(`input[name="role"][value="${CSS.escape(preset)}"]`);
if (presetInput) presetInput.checked = true;

function syncRoleFields() {
  const role = form.role.value;
  // Dependiente o encargado se eligen arriba: el cargo se marca solo.
  const cargo = form.querySelector('input[name="role"]:checked')?.dataset.cargo;
  if (cargo) { const c = form.querySelector(`input[name="cargo"][value="${cargo}"]`); if (c) c.checked = true; }
  form.querySelectorAll('[data-for]').forEach((el) => { el.hidden = el.dataset.for !== role; });
}
form.addEventListener('change', (e) => { if (e.target.name === 'role') syncRoleFields(); });
// Tipo de aporte: al elegir uno, se explica qué es y el médico confirma que es el suyo.
const APORTE_EXPLICA = {
  anual: 'Aporte anual: se paga al completar el ciclo del año, según los meses en que recetas medicamentos FERSUAZ.',
  mensual: 'Aporte mensual: un monto fijo por cada mes en que cumples las condiciones.',
  rango: 'Aporte por rango: depende de la cantidad de recetas válidas que tengas cada mes.',
};
// La caja «Sí, estoy seguro» se crea aquí si la página guardada en el teléfono no la trae (29/12/2026: en iPhone
// quedaba oculta con el tipo ya marcado y el médico no podía seguir).
function cajaConfirma() {
  let caja = document.getElementById('aporte-confirma');
  if (!caja) {
    caja = document.createElement('div'); caja.className = 'aporte-confirma'; caja.id = 'aporte-confirma'; caja.hidden = true;
    caja.innerHTML = '<p id="aporte-confirma-texto" aria-live="polite"></p><label class="check"><input type="checkbox" id="aporteSeguro"><span>Sí, estoy seguro: este es mi tipo de aporte.</span></label>';
    const fs = form.querySelector('fieldset.aporte-tipo'); const err = document.getElementById('aporteTipo-error');
    if (err && err.parentNode === fs) fs.insertBefore(caja, err); else fs?.appendChild(caja);
  }
  return caja;
}
function mostrarConfirma({ limpiar = false } = {}) {
  const marcado = form.querySelector('input[name="aporteTipo"]:checked');
  const caja = cajaConfirma();
  if (!marcado) { caja.hidden = true; caja.style.display = 'none'; return; }
  document.getElementById('aporte-confirma-texto').textContent = `${APORTE_EXPLICA[marcado.value] ?? ''} ¿Es este tu tipo de aporte?`;
  if (limpiar) document.getElementById('aporteSeguro').checked = false;
  caja.hidden = false; caja.style.display = 'grid';
}
form.addEventListener('change', (e) => { if (e.target.name === 'aporteTipo') mostrarConfirma({ limpiar: true }); });
form.addEventListener('click', (e) => { if (e.target.closest?.('.aporte-op')) setTimeout(() => mostrarConfirma(), 0); });
window.addEventListener('pageshow', () => mostrarConfirma());
mostrarConfirma();
syncRoleFields();

// ---- Dependiente: provincia, municipio y farmacia del catálogo
const baseApi = () => apiBase() || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://localhost:8080' : '');
const sp = document.getElementById('dep-provincia'); const sm = document.getElementById('dep-municipio');
const buscar = document.getElementById('dep-buscar'); const resultados = document.getElementById('dep-resultados');
const noEsta = document.getElementById('dep-no-esta'); const manual = document.getElementById('dep-manual');
let division = null; let elegida = null; let espera;
const opcion = (value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; };
async function cargarDivision() {
  if (division || !baseApi()) return;
  try { division = await (await fetch(`${baseApi()}/api/publico/division`)).json(); } catch { return; }
  sp.replaceChildren(opcion('', 'Elige la provincia'), ...division.provincias.map((p) => opcion(p, p)));
}
function pintarResultados(items, total) {
  resultados.replaceChildren();
  if (!items.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'No encontramos farmacias con ese nombre en este municipio.'; resultados.append(p); return; }
  for (const f of items) {
    const l = document.createElement('label'); l.className = 'farmacia-opcion';
    const r = document.createElement('input'); r.type = 'radio'; r.name = 'farmaciaId'; r.value = f.id; r.checked = elegida === f.id;
    r.addEventListener('change', () => { elegida = f.id; });
    const t = document.createElement('span'); const b = document.createElement('strong'); b.textContent = f.nombre;
    const d = document.createElement('small'); d.textContent = [f.sector, f.direccion].filter(Boolean).join(', ');
    t.append(b, d); l.append(r, t); resultados.append(l);
  }
  if (total > items.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = `Mostrando ${items.length} de ${total}. Escribe parte del nombre para afinar.`; resultados.append(p); }
}
async function buscarFarmacias() {
  if (!sp.value || !sm.value || !baseApi()) return;
  const q = new URLSearchParams({ provincia: sp.value, municipio: sm.value, q: buscar.value.trim() });
  try { const r = await (await fetch(`${baseApi()}/api/publico/farmacias?${q}`)).json(); pintarResultados(r.items ?? [], r.total ?? 0); } catch { /* sin conexión */ }
}
sp.addEventListener('change', () => {
  const ms = division?.municipios?.[sp.value] ?? [];
  sm.replaceChildren(opcion('', ms.length ? 'Elige el municipio' : 'Elige primero la provincia'), ...ms.map((m) => opcion(m, m)));
  sm.disabled = !ms.length; buscar.disabled = true; elegida = null; resultados.replaceChildren();
});
sm.addEventListener('change', () => { buscar.disabled = !sm.value; elegida = null; buscarFarmacias(); });
buscar.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(buscarFarmacias, 250); });
// "No encuentro mi farmacia": se ocultan el buscador y la lista; queda solo el nombre de la farmacia.
noEsta.addEventListener('change', () => {
  const on = noEsta.checked;
  manual.hidden = !on; resultados.hidden = on; buscar.closest('.field').hidden = on;
  if (on) { elegida = null; resultados.querySelectorAll('input[name="farmaciaId"]').forEach((r) => { r.checked = false; }); setTimeout(() => document.getElementById('pharmacy').focus(), 0); }
});
form.addEventListener('change', (e) => { if (e.target.name === 'role' && ['dependiente', 'medico'].includes(form.role.value)) cargarDivision().then(prepararMedico); });
if (['dependiente', 'medico'].includes(form.role.value)) cargarDivision().then(prepararMedico);

// ---- Médico: especialidad, varias provincias y municipios, y sus clínicas u hospitales
const mEsp = document.getElementById('med-especialidad'); const mProv = document.getElementById('med-provincias'); const mMun = document.getElementById('med-municipios');
const mRes = document.getElementById('med-resultados'); const mEleg = document.getElementById('med-elegidos');
const mNoEsta = document.getElementById('med-no-esta'); const mManual = document.getElementById('med-manual');
const provs = new Set(); const muns = new Set(); const lugares = new Map(); // clave → { establecimientoId } o { nombre, tipo, provincia, municipio }
let lugaresZona = []; let mListo = false;
const TIPO_TXT = { hospital: 'Hospital', clinica: 'Clínica', consultorio: 'Consultorio', diagnostico: 'Centro diagnóstico', cpn: 'Primer nivel', unap: 'UNAP' };
const nodo = (tag, props = {}, ...hijos) => { const e = Object.assign(document.createElement(tag), props); e.append(...hijos.filter((x) => x != null)); return e; };
const marca = (valor, texto, marcado, alCambiar) => { const c = nodo('input', { type: 'checkbox', value: valor, checked: marcado }); c.addEventListener('change', () => alCambiar(c.checked)); return nodo('label', { className: 'marca' }, c, nodo('span', { textContent: texto })); };
// Desglose para las listas de marcar: un botón muestra lo elegido; al abrirlo aparecen el buscador y la lista.
// Así provincias y municipios no ocupan la pantalla hasta que se necesitan.
const desgloses = [];
function cajaMarcas(lista, nombre, singular, plural, { vacioTexto = `Elige ${plural === 'elegidas' ? 'tus provincias' : 'tus municipios'}`, sinOpciones = 'Elige primero la provincia', agregar = null } = {}) {
  if (!lista || lista.closest('.marcas-caja')) return () => {};
  const id = `${lista.id}-panel`;
  const envoltura = nodo('div', { className: 'desglose' });
  const texto = nodo('span', { className: 'desglose-texto' });
  const boton = nodo('button', { type: 'button', className: 'desglose-boton' }, texto);
  boton.insertAdjacentHTML('beforeend', '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>');
  boton.setAttribute('aria-expanded', 'false'); boton.setAttribute('aria-controls', id);
  const caja = nodo('div', { className: 'marcas-caja desglose-panel', id, hidden: true });
  const filtro = nodo('input', { type: 'search', className: 'marcas-filtro', placeholder: `Buscar ${nombre}`, autocomplete: 'off' });
  filtro.setAttribute('aria-label', `Buscar ${nombre}`);
  const vacio = nodo('p', { className: 'marcas-vacio', hidden: true, textContent: 'Sin coincidencias.' });
  const listo = nodo('button', { type: 'button', className: 'desglose-listo', textContent: 'Listo' });
  lista.before(envoltura); envoltura.append(boton, caja); caja.append(filtro, lista, vacio, listo);
  const etq = envoltura.parentElement.querySelector('.etq'); const cuenta = nodo('span', { className: 'cuenta' }); etq?.append(cuenta);
  if (etq) { etq.id ||= `${lista.id}-etq`; boton.setAttribute('aria-labelledby', `${etq.id} ${lista.id}-txt`); texto.id = `${lista.id}-txt`; }
  const abrir = (si) => {
    if (si) desgloses.forEach((d) => d !== control && d.abrir(false));
    caja.hidden = !si; boton.setAttribute('aria-expanded', String(si)); envoltura.classList.toggle('abierto', si);
    if (si) filtro.focus({ preventScroll: true });
  };
  const aplicar = () => {
    const k = sinT(filtro.value.trim()); let vistos = 0;
    lista.querySelectorAll('.marca').forEach((m) => { const ve = !k || sinT(m.textContent).includes(k); m.hidden = !ve; if (ve) vistos++; });
    lista.querySelectorAll('.grupo').forEach((g) => { let n = g.nextElementSibling, alguno = false; while (n && !n.classList.contains('grupo')) { if (!n.hidden) alguno = true; n = n.nextElementSibling; } g.hidden = !alguno; });
    vacio.hidden = !k || vistos > 0;
    lista.classList.toggle('sin-vistos', Boolean(k) && vistos === 0);
    if (agregar && !vacio.hidden) {
      const escrito = filtro.value.trim();
      const b = nodo('button', { type: 'button', className: 'desglose-agregar', textContent: `Agregar «${escrito}»` });
      b.addEventListener('click', () => { abrir(false); agregar(escrito); });
      vacio.replaceChildren('No está en la lista. ', b);
    }
    const elegidos = [...lista.querySelectorAll('.marca input:checked')].map((c) => c.closest('.marca').textContent.trim());
    const n = elegidos.length;
    cuenta.textContent = n ? `${n} ${n === 1 ? singular : plural}` : '';
    const hay = Boolean(lista.querySelector('.marca'));
    boton.disabled = !hay; if (!hay && !caja.hidden) abrir(false);
    texto.textContent = !hay ? (typeof sinOpciones === 'function' ? sinOpciones() : sinOpciones) : !n ? vacioTexto : n <= 2 ? elegidos.join(', ') : `${elegidos.slice(0, 2).join(', ')} y ${n - 2} más`;
    envoltura.classList.toggle('con-eleccion', n > 0);
  };
  const control = { abrir };
  desgloses.push(control);
  boton.addEventListener('click', () => abrir(caja.hidden));
  listo.addEventListener('click', () => { abrir(false); boton.focus(); });
  envoltura.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !caja.hidden) { e.preventDefault(); abrir(false); boton.focus(); } });
  document.addEventListener('click', (e) => { if (!caja.hidden && !envoltura.contains(e.target)) abrir(false); });
  filtro.addEventListener('input', aplicar); lista.addEventListener('change', aplicar);
  // Al marcar una opción el desglose se cierra solo (29/12/2026); para elegir otra se vuelve a abrir.
  lista.addEventListener('change', (e) => {
    if (!e.target.checked) return;
    filtro.value = ''; aplicar(); abrir(false); boton.focus({ preventScroll: true });
  });
  new MutationObserver(aplicar).observe(lista, { childList: true });
  aplicar(); return aplicar;
}
async function prepararMedico() {
  if (mListo || form.role.value !== 'medico' || !division) return; mListo = true;
  try { const r = await (await fetch(`${baseApi()}/api/publico/especialidades`)).json(); mEsp.append(...r.items.map((x) => opcion(x, x))); } catch { /* sin conexión */ }
  cajaMarcas(mProv, 'provincia', 'elegida', 'elegidas'); cajaMarcas(mMun, 'municipio', 'elegido', 'elegidos');
  mProv.replaceChildren(...division.provincias.map((p) => marca(p, p, false, (si) => { si ? provs.add(p) : provs.delete(p); pintarMunicipios(); cargarLugares(); })));
}
function pintarMunicipios() {
  for (const m of [...muns]) if (![...provs].some((p) => (division.municipios[p] ?? []).includes(m))) muns.delete(m);
  if (!provs.size) { mMun.replaceChildren(nodo('p', { className: 'hint', textContent: 'Elige primero la provincia.' })); return; }
  mMun.replaceChildren(...[...provs].flatMap((p) => [nodo('strong', { className: 'grupo', textContent: p }), ...(division.municipios[p] ?? []).map((m) => marca(m, m, muns.has(m), (si) => { si ? muns.add(m) : muns.delete(m); cargarLugares(); document.getElementById('med-m-prov').dispatchEvent(new Event('change')); }))]));
  const mp = document.getElementById('med-m-prov'); mp.replaceChildren(...[...provs].map((p) => opcion(p, p))); mp.dispatchEvent(new Event('change'));
}
// Clínicas y hospitales: todos los de las provincias elegidas, primero los de sus municipios, en un desglose con buscador.
let aplicarLugares = () => {};
async function cargarLugares() {
  if (!provs.size) { lugaresZona = []; pintarLugares(); return; }
  const q = new URLSearchParams({ provincia: [...provs].join(',') });
  try { lugaresZona = (await (await fetch(`${baseApi()}/api/publico/establecimientos?${q}`)).json()).items ?? []; } catch { lugaresZona = []; }
  pintarLugares();
}
const sinT = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function pintarLugares() {
  const grupos = new Map();
  const orden = [...lugaresZona].sort((a, b) => (muns.has(b.municipio) - muns.has(a.municipio)) || a.municipio.localeCompare(b.municipio, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
  for (const x of orden) { const g = provs.size > 1 ? `${x.municipio}, ${x.provincia}` : x.municipio; if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(x); }
  mRes.replaceChildren(...[...grupos].flatMap(([g, xs]) => [nodo('strong', { className: 'grupo', textContent: g }),
    ...xs.map((x) => marca(x.id, `${x.nombre} · ${TIPO_TXT[x.tipo] ?? x.tipo}`, lugares.has(x.id), (si) => { si ? lugares.set(x.id, { establecimientoId: x.id, nombre: x.nombre }) : lugares.delete(x.id); pintarElegidos(); }))]));
  aplicarLugares();
}
/** "Agregar «nombre»" desde el buscador: abre el formulario del lugar nuevo con el nombre ya escrito. */
function agregarDesdeBuscador(nombre) {
  mNoEsta.checked = true; modoNoEsta();
  const inp = document.getElementById('med-m-nombre'); inp.value = nombre; setTimeout(() => inp.focus(), 0);
}
aplicarLugares = cajaMarcas(mRes, 'clínica u hospital', 'elegido', 'elegidos', {
  vacioTexto: 'Elige tus clínicas u hospitales',
  sinOpciones: () => (provs.size ? 'No hay lugares registrados en tu provincia: agrega el tuyo' : 'Elige primero tu provincia'),
  agregar: agregarDesdeBuscador,
});
function pintarElegidos() {
  mEleg.replaceChildren(...(lugares.size ? [nodo('span', { className: 'hint', textContent: 'Trabajas en: ' })] : []),
    ...[...lugares].map(([k, l]) => { const b = nodo('button', { type: 'button', className: 'chip-quitar', textContent: `${l.nombre} ×`, ariaLabel: `Quitar ${l.nombre}` }); b.addEventListener('click', () => { lugares.delete(k); pintarElegidos(); pintarLugares(); }); return b; }));
}
// "No encuentro un lugar": se oculta la lista y queda solo el formulario para agregar el lugar.
function modoNoEsta() {
  const on = mNoEsta.checked;
  mManual.hidden = !on;
  mRes.closest('.field').hidden = on;
  const lg = mManual.closest('fieldset')?.querySelector('legend');
  if (lg) lg.textContent = on ? 'Agrega tu lugar de trabajo' : 'Clínicas u hospitales donde trabajas';
  if (!on) aplicarLugares();
  if (on) setTimeout(() => document.getElementById('med-m-nombre').focus(), 0);
}
mNoEsta.addEventListener('change', modoNoEsta);
// Municipio del lugar nuevo: primero los que el médico eligió en "Tu zona", y queda puesto el primero de ellos.
document.getElementById('med-m-prov').addEventListener('change', (e) => {
  const ms = division?.municipios?.[e.target.value] ?? []; const suyos = ms.filter((m) => muns.has(m));
  const sel = document.getElementById('med-m-mun'); sel.replaceChildren(...[...suyos, ...ms.filter((m) => !muns.has(m))].map((m) => opcion(m, m)));
  if (suyos.length) sel.value = suyos[0];
});
/**
 * "Agregar este lugar": se guarda en el momento (pendiente de validar), para que salga en la lista del próximo
 * médico. Si ya existía con ese nombre en el municipio, se usa ese. Sin conexión, se guarda al crear la cuenta.
 */
let agregando = null;
async function agregarLugar() {
  const inp = document.getElementById('med-m-nombre'); const btn = document.getElementById('med-m-agregar');
  const nombre = inp.value.trim(); const err = document.getElementById('lugares-error');
  const provincia = document.getElementById('med-m-prov').value; const municipio = document.getElementById('med-m-mun').value;
  const tipo = document.getElementById('med-m-tipo').value;
  if (nombre.length < 3) { err.textContent = 'Escribe el nombre del lugar.'; inp.focus(); return false; }
  if (!provincia || !municipio) { err.textContent = 'Elige primero la provincia, y luego el municipio del lugar.'; return false; }
  btn.disabled = true; const txt = btn.textContent; btn.textContent = 'Guardando…'; err.textContent = '';
  try {
    const r = await fetch(`${baseApi()}/api/publico/establecimientos`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nombre, tipo, provincia, municipio }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 422 || r.status === 429) { err.textContent = j.fields ? Object.values(j.fields)[0] : j.error ?? 'No se pudo agregar el lugar.'; return false; }
    if (!r.ok || !j.item) throw new Error(j.error ?? 'sin respuesta');
    const x = j.item;
    lugares.set(x.id, { establecimientoId: x.id, nombre: x.nombre });
    if (!lugaresZona.some((y) => y.id === x.id)) lugaresZona.push(x);
    pintarLugares();
  } catch {
    // Sin conexión con el servidor: queda escrito y se crea al enviar el registro.
    lugares.set(`nuevo:${sinT(nombre)}:${municipio}`, { nombre, tipo, provincia, municipio });
  } finally { btn.disabled = false; btn.textContent = txt; }
  inp.value = ''; pintarElegidos();
  setStatus('ok', `Listo: agregamos "${nombre}". Puedes agregar otro o tocar Siguiente.`);
  return true;
}
document.getElementById('med-m-agregar').addEventListener('click', () => { agregando ??= agregarLugar().finally(() => { agregando = null; }); });
activarTelefono(form.elements.phone);

// ---- Correo: forma, error típico (gmial.com), dominio que exista y reciba correo, y "Repite tu correo".
// Ningún sistema puede confirmar que el buzón existe sin enviarle un correo; esto atrapa los errores al escribirlo.
const emailIn = form.elements.email; const emailErr = document.getElementById('email-error');
let correoConfirmado = false; let revisado = { email: '', ok: false };
function mostrarRevision(r, email) {
  emailErr.replaceChildren();
  if (!r || r.ok) { emailIn.removeAttribute('aria-invalid'); return; }
  emailIn.setAttribute('aria-invalid', 'true');
  emailErr.append(r.mensaje ?? 'Revisa tu correo.');
  if (r.sugerencia) {
    const usar = document.createElement('button'); usar.type = 'button'; usar.className = 'sugerencia'; usar.textContent = `Usar ${r.sugerencia}`;
    usar.addEventListener('click', () => { emailIn.value = r.sugerencia; correoConfirmado = false; revisado = { email: '', ok: false }; emailErr.replaceChildren(); emailIn.removeAttribute('aria-invalid'); emailIn.focus(); });
    const bien = document.createElement('button'); bien.type = 'button'; bien.className = 'sugerencia'; bien.textContent = 'Mi correo está bien';
    bien.addEventListener('click', async () => { correoConfirmado = true; mostrarRevision(await revisarCorreoServidor(email), email); });
    emailErr.append(' ', usar, ' ', bien);
  }
}
/** Pregunta al servidor si el dominio existe y recibe correo. Sin conexión, solo la revisión local. */
async function revisarCorreoServidor(email) {
  const local = !correoValido(email) ? { ok: false, mensaje: 'Revisa el correo: debe ser como nombre@dominio.com, sin espacios.' }
    : (!correoConfirmado && sugerirCorreo(email)) ? { ok: false, sugerencia: sugerirCorreo(email), mensaje: `¿Quisiste decir ${sugerirCorreo(email)}? Si tu correo está bien escrito, confírmalo.` } : null;
  if (local) { revisado = { email, ok: false }; return local; }
  const base = baseApi();
  if (!base) { revisado = { email, ok: true }; return { ok: true }; }
  try {
    const res = await fetch(`${base}/api/auth/revisar-correo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, correoConfirmado }) });
    const r = res.ok ? await res.json() : { ok: true };
    revisado = { email, ok: Boolean(r.ok) }; return r;
  } catch { revisado = { email, ok: true }; return { ok: true }; }
}
emailIn.addEventListener('blur', async () => { const v = emailIn.value.trim().toLowerCase(); if (v) mostrarRevision(await revisarCorreoServidor(v), v); });
emailIn.addEventListener('input', () => { correoConfirmado = false; cod = { ...COD0 }; revisado = { email: '', ok: false }; if (emailErr.textContent) { emailErr.replaceChildren(); emailIn.removeAttribute('aria-invalid'); } });

// ---- Código al correo: prueba que el correo existe y es de la persona antes de crear la cuenta.
// Obligatorio; si después de 2 envíos no le llega (o Amazon SES no pudo enviarlo), puede seguir y confirmarlo luego.
const COD0 = { email: '', verificado: false, sinCodigo: false, puedeSeguir: false };
let cod = { ...COD0 }; let sinCorreoServidor = false; let esperaReenvio;
const codIn = form.elements.codigoCorreo; const codErr = document.getElementById('codigoCorreo-error');
const reenviar = document.getElementById('codigo-reenviar'); const seguirCaja = document.getElementById('codigo-seguir');
const pintarCodigo = () => { document.getElementById('codigo-correo').textContent = cod.email; seguirCaja.hidden = !cod.puedeSeguir; };
function contarReenvio(seg = 60) {
  clearInterval(esperaReenvio); reenviar.disabled = true;
  const paso = () => { reenviar.textContent = seg > 0 ? `Enviar otro código (${seg} s)` : 'Enviar otro código'; if (seg-- <= 0) { clearInterval(esperaReenvio); reenviar.disabled = false; } };
  paso(); esperaReenvio = setInterval(paso, 1000);
}
/** Envía el código. Devuelve true si se puede pasar al paso del código (o saltarlo si el servidor no envía correos). */
async function pedirCodigo(email, reenvio = false) {
  const base = baseApi();
  if (!base) { sinCorreoServidor = true; return true; }
  codErr.textContent = '';
  try {
    const res = await fetch(`${base}/api/auth/registro/codigo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, fullName: form.elements.fullName.value, correoConfirmado }) });
    const b = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (b.fields?.email) { if (!reenvio) { mostrarRevision({ ok: false, mensaje: b.fields.email, sugerencia: b.fields.emailSugerencia }, email); emailIn.focus(); } else codErr.textContent = b.fields.email; setStatus('error', `Para seguir: ${b.fields.email}`); return false; }
      const m = b.fields?.codigoCorreo ?? b.error ?? 'No pudimos enviar el código. Intenta de nuevo.';
      if (reenvio) { codErr.textContent = m; return false; }
      setStatus('error', m); return false;
    }
    if (b.sinCorreo) { sinCorreoServidor = true; pintarPasos(); return true; }
    cod = { ...COD0, email, puedeSeguir: Boolean(b.puedeSeguir) }; codIn.value = '';
    pintarCodigo(); contarReenvio();
    if (b.noEnviado) codErr.textContent = b.mensaje;
    else if (reenvio) setStatus('ok', `Te enviamos otro código a ${email}.`);
    return true;
  } catch { setStatus('error', 'No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.'); return false; }
}
// Si tocó "Verificar mi correo" en el correo, puede seguir sin escribir el código.
async function confirmadoConBoton() {
  try {
    const res = await fetch(`${baseApi()}/api/auth/registro/verificar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: cod.email, codigo: '' }) });
    if (!res.ok) return false;
    cod.verificado = true; codErr.textContent = ''; codIn.removeAttribute('aria-invalid'); setStatus('ok', 'Listo, tu correo quedó confirmado.');
    return true;
  } catch { return false; }
}
async function verificarCodigo() {
  const codigo = codIn.value.replace(/\D/g, '');
  if (!codigo && await confirmadoConBoton()) return true;
  if (codigo.length !== 6) { codErr.textContent = 'Escribe los 6 números del código.'; codIn.setAttribute('aria-invalid', 'true'); codIn.focus(); setStatus('error', 'Para seguir: escribe el código que te enviamos.'); return false; }
  try {
    const res = await fetch(`${baseApi()}/api/auth/registro/verificar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: cod.email, codigo }) });
    const b = await res.json().catch(() => ({}));
    if (!res.ok) { codErr.textContent = b.fields?.codigoCorreo ?? b.error ?? 'El código no es correcto.'; codIn.setAttribute('aria-invalid', 'true'); codIn.focus(); setStatus('error', `Para seguir: ${codErr.textContent}`); return false; }
    cod.verificado = true; codErr.textContent = ''; codIn.removeAttribute('aria-invalid'); setStatus('ok', 'Listo, tu correo quedó confirmado.');
    return true;
  } catch { setStatus('error', 'No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.'); return false; }
}
reenviar?.addEventListener('click', () => { if (cod.email) pedirCodigo(cod.email, true); });
document.getElementById('codigo-cambiar')?.addEventListener('click', () => { const i = pasosVisibles().findIndex((p) => p.id === 'datos'); cod = { ...COD0 }; irA(i); emailIn.focus(); emailIn.select(); });
document.getElementById('codigo-sin')?.addEventListener('click', () => { cod.sinCodigo = true; siguiente(); });
codIn?.addEventListener('input', () => { if (codErr.textContent) { codErr.textContent = ''; codIn.removeAttribute('aria-invalid'); } if (codIn.value.replace(/\D/g, '').length === 6 && !cod.verificado) siguiente(); });

function showErrors(errors = {}) {
  for (const f of FIELDS) {
    const msg = errors[f] ?? '';
    const el = document.getElementById(`${f}-error`);
    if (el) el.textContent = msg;
    const input = form.elements[f];
    if (input && 'setAttribute' in input) input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }
  const first = FIELDS.find((f) => errors[f]);
  if (first) (form.elements[first]?.[0] ?? form.elements[first])?.focus?.();
}

function localValidate(d) {
  const e = {};
  if (!d.role) e.role = 'Elige el tipo de usuario.';
  if (d.fullName.trim().length < 3) e.fullName = 'Escribe tu nombre completo.';
  if (!['F', 'M'].includes(d.sexo)) e.sexo = 'Elige femenino o masculino.';
  if (!correoValido(d.email)) e.email = 'Escribe un correo válido, por ejemplo nombre@fersuaz.net.';
  if (!d.phone.trim()) e.phone = 'Escribe tu teléfono: 10 dígitos que empiecen por 809, 829 o 849.';
  else if (!/^(?:\+?1)?(809|829|849)\d{7}$/.test(d.phone.replace(/[\s\-().]/g, ''))) e.phone = 'Usa un teléfono dominicano de 10 dígitos que empiece por 809, 829 o 849.';
  if (d.role === 'representante' && !d.position) e.position = 'Elige tu posición.';
  if (d.role === 'dependiente' && !d.position) e.cargo = 'Elige tu cargo: Dependiente o Encargado.';
  if (d.role === 'dependiente' && !d.province) e.province = 'Elige la provincia de tu farmacia.';
  if (d.role === 'dependiente' && !d.municipio) e.municipio = 'Elige el municipio de tu farmacia.';
  if (d.role === 'dependiente' && !d.farmaciaId && !noEsta.checked) e.farmaciaId = 'Elige tu farmacia de la lista, o marca "No encuentro mi farmacia".';
  if (d.role === 'dependiente' && noEsta.checked && d.pharmacy.trim().length < 2) e.pharmacy = 'Escribe el nombre de la farmacia donde trabajas.';
  if (d.role === 'medico' && !d.especialidad) e.especialidad = 'Elige tu especialidad.';
  if (d.role === 'medico' && !provs.size) e.zona = 'Toca al menos una provincia donde trabajas.';
  if (d.role === 'medico' && !d.lugares.length) e.lugares = mNoEsta.checked ? 'Escribe el nombre del lugar donde trabajas, o toca uno de la lista.' : 'Elige al menos una clínica u hospital donde trabajas. Si no está, marca "No está mi lugar" y escribe su nombre.';
  if (d.role === 'medico' && !d.aporteTipo) e.aporteTipo = 'Elige el tipo de aporte: anual, mensual o por rango.';
  else if (d.role === 'medico' && (mostrarConfirma(), !document.getElementById('aporteSeguro')?.checked)) e.aporteTipo = 'Lee la explicación y marca que estás seguro de tu tipo de aporte.';
  if (d.password.length < 10) e.password = 'La contraseña necesita al menos 10 caracteres.';
  else if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(d.password) || !/\d/.test(d.password)) e.password = 'La contraseña debe combinar letras y números.';
  if (!d.acceptsPrivacy) e.acceptsPrivacy = 'Debes aceptar la política de privacidad para continuar.';
  return e;
}

function setStatus(kind, text) { statusEl.dataset.kind = kind; statusEl.textContent = text; }

function leerDatos() {
  const fd = new FormData(form);
  const data = {
    role: fd.get('role') ?? '', fullName: fd.get('fullName') ?? '', sexo: fd.get('sexo') ?? '', email: fd.get('email') ?? '',
    phone: fd.get('phone') ?? '', position: (fd.get('role') === 'dependiente' ? fd.get('cargo') : fd.get('position')) ?? '', pharmacy: noEsta.checked ? fd.get('pharmacy') ?? '' : '',
    province: sp.value, municipio: sm.value, farmaciaId: noEsta.checked ? '' : (elegida ?? ''), password: fd.get('password') ?? '', acceptsPrivacy: form.acceptsPrivacy.checked,
  };
  if (correoConfirmado) data.correoConfirmado = true;
  if (cod.sinCodigo && !cod.verificado) data.sinCodigo = true;
  if (data.role !== 'dependiente') { delete data.farmaciaId; delete data.municipio; data.province = ''; }
  if (data.role === 'medico') { data.aporteTipo = fd.get('aporteTipo') ?? ''; data.especialidad = mEsp.value; data.lugares = [...lugares.values()].map((l) => (l.establecimientoId ? { establecimientoId: l.establecimientoId } : l)); }
  return data;
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  // En los pasos anteriores, Enter o Enviar solo avanzan.
  if (pasoActual < pasosVisibles().length - 1) { siguiente(); return; }
  const data = leerDatos();
  const errors = localValidate(data);
  showErrors(errors);
  if (Object.keys(errors).length) { irAlPasoDe(errors); setStatus('error', 'Revisa los campos marcados.'); return; }

  const base = apiBase() || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://localhost:8080' : '');
  if (!base) { setStatus('error', 'El registro todavía no está conectado al servidor. Configura la URL de la API en el despliegue.'); return; }

  submit.disabled = true; submit.textContent = 'Enviando solicitud…'; setStatus('', '');
  try {
    const res = await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      const correo = String(data.email ?? '');
      form.reset(); correoConfirmado = false; cod = { ...COD0 }; sinCorreoServidor = false; revisado = { email: '', ok: false }; syncRoleFields(); showErrors(); pasoMax = 0; irA(0, false); resultados.replaceChildren(); elegida = null; manual.hidden = true; resultados.hidden = false;
      lugares.clear(); provs.clear(); muns.clear(); pintarElegidos(); mListo = false;
      setStatus('ok', body.message ?? 'Solicitud enviada. Te avisaremos cuando sea aprobada.');
      // Cuenta creada: pasa a Iniciar sesión con su correo escrito y el mensaje (activa o por aprobar).
      document.dispatchEvent(new CustomEvent('fz:registrado', { detail: { email: correo, message: body.message, activa: body.user?.status === 'activo' } }));
    } else {
      showErrors(body.fields); irAlPasoDe(body.fields ?? {});
      if (body.fields?.email) mostrarRevision({ ok: false, mensaje: body.fields.email, sugerencia: body.fields.emailSugerencia }, String(data.email).trim().toLowerCase());
      setStatus('error', body.error ?? 'No pudimos enviar tu solicitud. Revisa los datos e intenta de nuevo.');
    }
  } catch {
    setStatus('error', 'No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.');
  } finally {
    submit.disabled = false; submit.textContent = 'Enviar solicitud';
  }
});


// ---- Registro por pasos: barra de progreso; no se ve ni se pasa al siguiente sin completar el actual.
const PASOS = [
  { id: 'funcion', titulo: 'Tu función', campos: ['role', 'cargo'] },
  { id: 'datos', titulo: 'Tus datos', campos: ['fullName', 'sexo', 'email', 'phone', 'position'] },
  { id: 'correo', titulo: 'Confirma tu correo', campos: ['codigoCorreo'] },
  { id: 'lugar', titulo: 'Tu farmacia', campos: ['province', 'municipio', 'farmaciaId', 'pharmacy'], solo: ['dependiente'] },
  // Médico: pasos cortos, uno por pantalla (especialidad, zona, lugares y aporte).
  { id: 'medEsp', titulo: 'Especialidad', campos: ['especialidad'], solo: ['medico'] },
  { id: 'medZona', titulo: 'Tu zona', campos: ['zona'], solo: ['medico'] },
  { id: 'medLugares', titulo: 'Dónde trabajas', campos: ['lugares'], solo: ['medico'] },
  { id: 'medAporte', titulo: 'Tu aporte', campos: ['aporteTipo'], solo: ['medico'] },
  { id: 'acceso', titulo: 'Tu acceso', campos: ['password', 'acceptsPrivacy'] },
];
let pasoActual = 0; let pasoMax = 0;
const cajas = {};
(function armarPasos() {
  const hijos = [...form.children].filter((el) => el.id !== 'status');
  const de = (el) => {
    if (el.querySelector?.('input[name="role"]')) return 'funcion';
    if (el.matches('.codigo-reg')) return 'correo';
    if (el.matches('.aporte-tipo')) return 'medAporte';
    if (el.matches('.medico-reg')) return 'medLugares';
    if (el.matches('[data-for="dependiente"]')) return 'lugar';
    if (el.querySelector?.('#password') || el.querySelector?.('#acceptsPrivacy') || el.id === 'acceptsPrivacy-error' || el.matches('.check') || el.id === 'submit' || el.matches('.acceso-nota')) return 'acceso';
    return 'datos';
  };
  for (const p of PASOS) { cajas[p.id] = document.createElement('div'); cajas[p.id].className = 'paso'; cajas[p.id].dataset.paso = p.id; cajas[p.id].setAttribute('role', 'group'); cajas[p.id].setAttribute('aria-label', p.titulo); }
  for (const el of hijos) cajas[de(el)].append(el);
  // El bloque del médico se reparte: especialidad y zona van en sus propios pasos.
  const fs = cajas.medLugares.querySelector('.medico-reg');
  const bloque = (clase, titulo, ayuda, ...hijos2) => { const f = document.createElement('fieldset'); f.className = `farmacia-buscar medico-reg ${clase}`; f.dataset.for = 'medico';
    const lg = document.createElement('legend'); lg.textContent = titulo; f.append(lg); if (ayuda) { const ph = document.createElement('p'); ph.className = 'hint'; ph.textContent = ayuda; f.append(ph); } f.append(...hijos2); return f; };
  const espField = mEsp.closest('.field');
  cajas.medEsp.append(bloque('medico-esp', '¿Cuál es tu especialidad?', 'Elígela de la lista; puedes escribir para buscarla.', espField));
  const zonaFila = mProv.closest('.row2'); const zonaAyuda = zonaFila.previousElementSibling?.matches('.hint') ? zonaFila.previousElementSibling : null; zonaAyuda?.remove();
  const zonaErr = document.createElement('p'); zonaErr.className = 'error'; zonaErr.id = 'zona-error'; zonaErr.setAttribute('role', 'alert');
  cajas.medZona.append(bloque('medico-zona', '¿En qué zona trabajas?', 'Elige tu provincia y luego tu municipio. Si trabajas en varios lugares, vuelve a abrir la lista y elige otro.', zonaFila, zonaErr));
  fs.classList.add('medico-lugares'); fs.querySelector('legend').textContent = 'Clínicas u hospitales donde trabajas';
  const barra = document.createElement('div'); barra.className = 'pasos-barra';
  // Cabecera "Paso 1 de 5 · 20 %", el nombre del paso y una barra en tramos (uno por paso).
  barra.innerHTML = '<div class="pasos-cabeza"><span class="pasos-contador"></span><span class="pasos-pct" aria-hidden="true"></span></div>'
    + '<p class="pasos-texto" aria-live="polite"></p>'
    + '<div class="pasos-riel" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span class="pasos-relleno"></span><ol class="pasos-tramos"></ol></div>';
  const nav = document.createElement('div'); nav.className = 'pasos-nav';
  nav.innerHTML = '<button type="button" class="btn-paso atras">Atrás</button><button type="button" class="btn btn-acceso adelante">Siguiente</button>';
  for (const p of PASOS) cajas[p.id].hidden = true;
  form.prepend(barra, ...PASOS.map((p) => cajas[p.id]));
  form.insertBefore(nav, document.getElementById('status'));
  nav.querySelector('.atras').addEventListener('click', () => irA(pasoActual - 1));
  nav.querySelector('.adelante').addEventListener('click', siguiente);
})();
function pasosVisibles() { const r = form.role.value; return PASOS.filter((p) => (!p.solo || !r || p.solo.includes(r)) && !(p.id === 'correo' && sinCorreoServidor)); }
function pintarPasos() {
  const vis = pasosVisibles(); const p = vis[pasoActual];
  for (const x of PASOS) cajas[x.id].hidden = x !== p;
  const pct = Math.round(((pasoActual + 1) / vis.length) * 100);
  form.querySelector('.pasos-contador').innerHTML = `Paso <strong>${pasoActual + 1}</strong> de ${vis.length}`;
  form.querySelector('.pasos-pct').textContent = `${pct} %`;
  form.querySelector('.pasos-texto').textContent = p.titulo;
  const riel = form.querySelector('.pasos-riel'); riel.setAttribute('aria-valuenow', String(pct)); riel.setAttribute('aria-valuetext', `Paso ${pasoActual + 1} de ${vis.length}, ${p.titulo}: ${pct} %`);
  riel.querySelector('.pasos-relleno').style.width = `${pct}%`;
  // Un tramo por paso: los completados se pueden tocar para volver; los siguientes no se abren todavía.
  const ol = riel.querySelector('.pasos-tramos'); ol.replaceChildren(...vis.map((x, i) => {
    const li = document.createElement('li'); li.className = i < pasoActual ? 'hecho' : i === pasoActual ? 'actual' : 'pendiente';
    if (i === pasoActual) li.setAttribute('aria-current', 'step');
    if (i < pasoActual) { const b = document.createElement('button'); b.type = 'button'; b.title = `Volver a ${x.titulo}`; b.setAttribute('aria-label', `Volver al paso ${i + 1}: ${x.titulo}`); b.addEventListener('click', () => irA(i)); li.append(b); }
    else li.title = `Paso ${i + 1}: ${x.titulo}`;
    return li;
  }));
  const ultimo = pasoActual === vis.length - 1;
  form.querySelector('.pasos-nav .atras').hidden = pasoActual === 0;
  form.querySelector('.pasos-nav .adelante').hidden = ultimo;
  document.getElementById('submit').hidden = !ultimo;
  form.querySelector('.acceso-nota')?.toggleAttribute('hidden', !ultimo);
}
function irA(i, enfocar = true) {
  const vis = pasosVisibles(); pasoActual = Math.max(0, Math.min(i, vis.length - 1));
  pintarPasos(); setStatus('', '');
  if (enfocar) {
    const caja = cajas[vis[pasoActual].id];
    // En el celular no se pone el cursor en un campo al cambiar de paso: abriría el teclado y taparía la pantalla.
    const tactil = window.matchMedia?.('(pointer: coarse)').matches;
    if (tactil) { caja.tabIndex = -1; caja.focus({ preventScroll: true }); }
    else (caja.querySelector('input:not([type=hidden]):not([disabled]), select:not([disabled])') ?? caja).focus({ preventScroll: true });
    form.querySelector('.pasos-barra').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}
function erroresDelPaso(p) {
  const todos = localValidate(leerDatos());
  return Object.fromEntries(Object.entries(todos).filter(([k]) => p.campos.includes(k)));
}
/** Si escribió un lugar nuevo ("No encuentro un lugar") pero no tocó "Agregar este lugar", se agrega solo. */
async function agregarLugarEscrito() {
  if (agregando) await agregando;
  if (form.role.value !== 'medico' || !mNoEsta.checked) return true;
  if (!document.getElementById('med-m-nombre').value.trim()) return true;
  return agregarLugar();
}
async function siguiente() {
  const vis = pasosVisibles(); const p = vis[pasoActual];
  if (p.id === 'medLugares' && !(await agregarLugarEscrito())) { setStatus('error', 'Revisa el lugar que escribiste.'); return; }
  const e = erroresDelPaso(p); showErrors(e);
  if (Object.keys(e).length) { setStatus('error', `Para seguir: ${Object.values(e)[0]}`); return; }
  if (p.id === 'datos') {
    const v = emailIn.value.trim().toLowerCase();
    const r = revisado.email === v && revisado.ok ? { ok: true } : await revisarCorreoServidor(v);
    if (!r.ok) { mostrarRevision(r, v); emailIn.focus(); setStatus('error', `Para seguir: ${r.mensaje}`); return; }
    if (cod.email !== v && !(await pedirCodigo(v))) return;
  }
  if (p.id === 'correo' && !cod.verificado && !cod.sinCodigo && !(await verificarCodigo())) return;
  pasoMax = Math.max(pasoMax, pasoActual + 1);
  irA(pasoActual + 1);
}
/** Un error del servidor puede ser de un paso anterior (por ejemplo, el correo ya existe): se vuelve a ese paso. */
function irAlPasoDe(errores) {
  const vis = pasosVisibles();
  const i = vis.findIndex((p) => p.campos.some((c) => errores[c] || Object.keys(errores).some((k) => k.startsWith(`${c}.`))));
  if (i >= 0 && i !== pasoActual) { irA(i); showErrors(errores); }
}
// Al elegir la función se avanza solo.
// Al elegir la función se pasa solo al siguiente paso. Dependiente: primero elige su cargo (Dependiente o Encargado).
form.addEventListener('change', (e) => {
  if (pasoActual !== 0) return;
  if (e.target.name === 'role' && form.role.value === 'dependiente' && !form.cargo.value) { setTimeout(() => form.querySelector('input[name="cargo"]')?.focus(), 60); return; }
  if (e.target.name === 'role' || e.target.name === 'cargo') { const ce = document.getElementById('cargo-error'); if (ce) ce.textContent = ''; pasoMax = 1; setTimeout(() => irA(1), 180); }
});
if (presetInput) { pasoMax = 1; pasoActual = 1; }
pintarPasos();

// Sexo: muestra el saludo que le corresponde (Sra./Sr.; si es médico, Dra./Dr.).
function pintarTratamiento() {
  const med = form.role.value === 'medico';
  const f = form.querySelector('[data-trat="F"]'); const m = form.querySelector('[data-trat="M"]');
  if (f) f.textContent = med ? '(Dra.)' : '(Sra.)';
  if (m) m.textContent = med ? '(Dr.)' : '(Sr.)';
}
form.addEventListener('change', (e) => { if (e.target.name === 'role') pintarTratamiento(); if (e.target.name === 'sexo') { const se = document.getElementById('sexo-error'); if (se) se.textContent = ''; setStatus('', ''); } });
pintarTratamiento();
