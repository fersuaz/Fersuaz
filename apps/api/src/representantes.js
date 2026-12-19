// Alta de representantes (Promotora, Visitador, Vendedor, PVC) por el administrador.
// Con nombre y apellido se crea el usuario (ej. jperez) y una contraseña temporal que se muestra una sola vez;
// el representante la cambia al entrar. En el mismo paso se asignan posición, zona, residencia y vehículo
// (o transporte público), para que su cronograma, km, combustible y viáticos se calculen solos.
import { randomInt } from 'node:crypto';
import { AuthError as HttpError } from './auth.js';
import { POSITIONS, STATUS } from './roles.js';
import { hashPassword } from './security.js';
import { normalizeName, errorClave } from './validation.js';
import { provinciaOficial, municipioOficial } from './territorio.js';
import { leerFilas, clave as claveCol } from './hojas.js';

const sinTilde = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y']); // Ashley de Jesús → ajesus
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

/** Usuario base: inicial del nombre + primer apellido, sin tildes ni espacios (José Pérez → jperez). */
export function usuarioBase(nombre, apellido) {
  const n = sinTilde(nombre).replace(/[^a-z]/g, ' ').trim().split(/\s+/)[0] ?? '';
  const a = sinTilde(apellido).replace(/[^a-z]/g, ' ').trim().split(/\s+/).find((x) => !PARTICULAS.has(x)) ?? '';
  if (!a) return n.slice(0, 24) || 'representante'; // solo un nombre (ej. Arianny → arianny)
  return `${n.slice(0, 1)}${a}`.slice(0, 24) || 'representante';
}
/** Contraseña temporal de 10 caracteres con letras y números, sin caracteres confusos (0/O, 1/l/I). */
export function claveTemporal() {
  const L = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ'; const D = '23456789';
  const todo = L + D;
  const c = [L[randomInt(L.length)], D[randomInt(D.length)], ...Array.from({ length: 8 }, () => todo[randomInt(todo.length)])];
  for (let i = c.length - 1; i > 0; i--) { const j = randomInt(i + 1); [c[i], c[j]] = [c[j], c[i]]; }
  return c.join('');
}

export function createAltaRepresentantes({ store, t, v, data, notificar }) {
  const permitir = (a) => {
    if (!(a?.status === STATUS.ACTIVO && ['administrador', 'gerencia'].includes(a.role))) throw new HttpError(403, 'Solo la administración o la gerencia registran representantes.');
  };
  async function usuarioLibre(base) {
    for (let i = 1; i < 500; i++) {
      const u = i === 1 ? base : `${base}${i}`;
      if (!(await store.findUserByUsername(u))) return u;
    }
    throw new HttpError(409, 'No pudimos generar un usuario libre.');
  }

  // Contraseña inicial: una global y fija (si la administración la configuró) o una temporal al azar.
  // En los dos casos el representante debe cambiarla al entrar por primera vez.
  async function claveInicial() {
    const [c] = data ? await data.list('configuracion', { clave: 'clave_inicial' }) : [];
    if (c?.valor?.hash) return { passwordHash: c.valor.hash, clave: null, global: true };
    const clave = claveTemporal();
    return { passwordHash: await hashPassword(clave), clave, global: false };
  }
  const credenciales = (usuario, ini) => ({ usuario, claveTemporal: ini.clave, claveInicialGlobal: ini.global });
  async function verClaveInicial(actor) {
    permitir(actor);
    const [c] = data ? await data.list('configuracion', { clave: 'clave_inicial' }) : [];
    return { configurada: Boolean(c?.valor?.hash), actualizada: c?.updatedAt ?? c?.createdAt ?? null };
  }
  async function guardarClaveInicial(actor, input = {}) {
    if (actor?.role !== 'administrador' || actor.status !== STATUS.ACTIVO) throw new HttpError(403, 'Solo la administración fija la contraseña inicial.');
    if (input.quitar) {
      const [c] = await data.list('configuracion', { clave: 'clave_inicial' });
      if (c) await data.update('configuracion', c.id, { valor: {}, actualizadoPor: actor.id });
      await store.addAudit({ actorId: actor.id, action: 'clave_inicial_quitada', entity: 'configuracion', entityId: 'clave_inicial' });
      return { configurada: false };
    }
    const err = errorClave(input.clave);
    if (err) throw new HttpError(422, 'Revisa los campos marcados.', { clave: err });
    const valor = { hash: await hashPassword(String(input.clave)) }; // solo se guarda cifrada; no se puede volver a ver
    const [c] = await data.list('configuracion', { clave: 'clave_inicial' });
    if (c) await data.update('configuracion', c.id, { valor, actualizadoPor: actor.id }); else await data.insert('configuracion', { clave: 'clave_inicial', valor, actualizadoPor: actor.id });
    await store.addAudit({ actorId: actor.id, action: 'clave_inicial_fijada', entity: 'configuracion', entityId: 'clave_inicial' });
    return { configurada: true };
  }

  async function alta(actor, input = {}) {
    permitir(actor);
    const e = {};
    const nombre = normalizeName(input.nombre); const apellido = normalizeName(input.apellido);
    if (nombre.length < 2) e.nombre = 'Escribe el nombre.';
    if (apellido.length < 2) e.apellido = 'Escribe el apellido.';
    if (!POSITIONS.includes(input.posicion)) e.posicion = 'Elige la posición: Visitador, PVC, Vendedor o Promotora.';
    const correo = String(input.correo ?? '').trim().toLowerCase() || null;
    if (correo && !EMAIL.test(correo)) e.correo = 'Escribe un correo válido o déjalo vacío.';
    else if (correo && (await store.findUserByEmail(correo))) e.correo = 'Ya existe una cuenta con ese correo.';
    const telefono = String(input.telefono ?? '').replace(/[^\d]/g, '');
    if (telefono && !/^(1)?(809|829|849)\d{7}$/.test(telefono)) e.telefono = 'Usa un teléfono dominicano de 10 dígitos.';
    const provincias = [...new Set((Array.isArray(input.provincias) ? input.provincias : []).map(provinciaOficial))];
    if (!provincias.length) e.provincias = 'Elige al menos una provincia que visitará.';
    else if (provincias.includes(null)) e.provincias = 'Hay provincias que no son oficiales.';
    for (const [p0, ms] of Object.entries(input.municipios ?? {})) {
      const p = provinciaOficial(p0);
      if (p && (ms ?? []).some((m) => !municipioOficial(p, m))) e.municipios = `Hay municipios que no pertenecen a ${p}.`;
    }
    if (!e.provincias && !e.municipios && POSITIONS.includes(input.posicion)) {
      const municipios = Object.fromEntries(Object.entries(input.municipios ?? {}).map(([p0, ms]) => [provinciaOficial(p0), (ms ?? []).map((m) => municipioOficial(provinciaOficial(p0), m))]).filter(([p]) => p));
      const cs = await t.conflictosZona({ provincias, municipios }, input.posicion, null);
      if (cs.length) e.provincias = t.mensajeConflicto(cs, input.posicion);
    }
    const rp = provinciaOficial(input.residencia?.provincia);
    const rm = rp && municipioOficial(rp, input.residencia?.municipio);
    if (!rp) e['residencia.provincia'] = 'Elige la provincia donde vive.';
    else if (!rm) e['residencia.municipio'] = 'Elige el municipio donde vive.';
    let perfil = null;
    try {
      perfil = v.prepararPerfil({ ...input, residencia: { provincia: rp, municipio: rm, direccion: input.residencia?.direccion, lat: input.residencia?.lat, lng: input.residencia?.lng } });
    } catch (err) { if (err.fields) Object.assign(e, Object.fromEntries(Object.entries(err.fields).filter(([k]) => !k.startsWith('residencia') || k === 'residencia.coordenadas'))); else throw err; }
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);

    const usuario = await usuarioLibre(usuarioBase(nombre, apellido));
    const ini = await claveInicial();
    const u = await store.createUser({
      fullName: `${nombre} ${apellido}`, email: correo, phone: telefono ? telefono.slice(-10).replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3') : null,
      role: 'representante', position: input.posicion, username: usuario, debeCambiarClave: true,
      passwordHash: ini.passwordHash, status: STATUS.ACTIVO,
    });
    await store.addAudit({ actorId: actor.id, action: 'representante_creado', entity: 'user', entityId: u.id, after: { usuario, posicion: u.position, provincias } });
    await t.asignarZona(actor, u.id, { provincias, municipios: input.municipios ?? {} });
    await v.guardarPerfil(actor, u.id, { ...input, residencia: perfil.residencia });
    return { representante: { id: u.id, nombre: u.fullName, posicion: u.position, usuario, correo }, ...credenciales(usuario, ini) };
  }

  /** Nueva contraseña temporal (si la olvidó). Se muestra una sola vez y debe cambiarla al entrar. */
  async function restablecerClave(actor, id) {
    permitir(actor);
    const u = await store.findUserById(id);
    if (!u || u.role !== 'representante') throw new HttpError(404, 'El representante no existe.');
    const ini = await claveInicial();
    let usuario = u.username;
    if (!usuario) {
      const [n, ...rest] = u.fullName.split(' ');
      usuario = await usuarioLibre(usuarioBase(n, rest.join(' ')));
    }
    await store.updateUser(u.id, { passwordHash: ini.passwordHash, debeCambiarClave: true, ...(u.username ? {} : { username: usuario }) });
    await store.addAudit({ actorId: actor.id, action: ini.global ? 'clave_inicial_asignada' : 'clave_temporal_generada', entity: 'user', entityId: u.id });
    return credenciales(usuario, ini);
  }
  async function representante(id) {
    const u = await store.findUserById(id);
    if (!u || u.role !== 'representante') throw new HttpError(404, 'El representante no existe.');
    return u;
  }
  /** Corregir nombre, teléfono o correo. El usuario de acceso no cambia (para no dejarlo fuera). */
  async function editar(actor, id, input = {}) {
    permitir(actor);
    const u = await representante(id);
    const e = {}; const patch = {};
    if (input.nombre !== undefined || input.apellido !== undefined) {
      const nombre = normalizeName(input.nombre); const apellido = normalizeName(input.apellido);
      if (nombre.length < 2) e.nombre = 'Escribe el nombre.';
      if (apellido.length < 2) e.apellido = 'Escribe el apellido.';
      patch.fullName = `${nombre} ${apellido}`.trim();
    }
    if (input.telefono !== undefined && input.telefono !== '') {
      const d = String(input.telefono).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      if (!/^(809|829|849)\d{7}$/.test(d)) e.telefono = 'Escribe un teléfono dominicano (809, 829 u 849).';
      else patch.phone = `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
    }
    if (input.correo !== undefined && input.correo !== '') {
      const c = String(input.correo).trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(c)) e.correo = 'Escribe un correo válido.';
      else { const otro = await store.findUserByEmail(c); if (otro && otro.id !== u.id) e.correo = 'Ese correo ya lo usa otra cuenta.'; else patch.email = c; }
    }
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    if (!Object.keys(patch).length) return { item: vistaRep(u) };
    // Si cambia el nombre, cambia su usuario y vuelve a la contraseña inicial (debe cambiarla al entrar).
    let cred = null;
    if (patch.fullName && patch.fullName !== u.fullName) {
      const base = usuarioBase(normalizeName(input.nombre), normalizeName(input.apellido));
      const usuario = base === u.username ? base : await usuarioLibre(base);
      const ini = await claveInicial();
      Object.assign(patch, { username: usuario, passwordHash: ini.passwordHash, debeCambiarClave: true });
      cred = credenciales(usuario, ini);
    }
    const out = await store.updateUser(u.id, patch);
    const { passwordHash, ...sinClave } = patch;
    await store.addAudit({ actorId: actor.id, action: 'representante_editado', entity: 'user', entityId: u.id, before: { fullName: u.fullName, username: u.username ?? null, phone: u.phone ?? null, email: u.email ?? null }, after: sinClave });
    return { item: vistaRep(out), ...(cred ?? {}) };
  }
  const vistaRep = (u) => ({ id: u.id, fullName: u.fullName, username: u.username ?? null, email: u.email ?? null, phone: u.phone ?? null, position: u.position ?? null, status: u.status });
  /**
   * Dar de baja: la cuenta queda inactiva (no entra más), su territorio queda libre para otro de su posición y
   * se anulan sus días de cronograma futuros sin jornada. Su historial (jornadas, viáticos, recetas) se conserva.
   */
  async function baja(actor, id, motivo) {
    permitir(actor);
    const u = await representante(id);
    if (u.status !== STATUS.ACTIVO) throw new HttpError(409, 'Este representante ya está dado de baja.');
    const m = normalizeName(motivo);
    if (m.length < 3) throw new HttpError(422, 'Revisa los campos marcados.', { motivo: 'Escribe el motivo de la baja.' });
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' });
    let anulados = 0;
    if (data) {
      const js = await data.list('jornadas', { representanteId: u.id });
      for (const c of await data.list('cronogramas', { representanteId: u.id })) {
        if (c.estado !== 'aprobado' || c.fecha < hoy || js.some((j) => j.cronogramaId === c.id && j.estado !== 'cancelada')) continue;
        await data.update('cronogramas', c.id, { estado: 'anulado', motivo: `Baja del representante: ${m}` }); anulados++;
      }
    }
    const out = await store.updateUser(u.id, { status: STATUS.INACTIVO });
    await store.addAudit({ actorId: actor.id, action: 'representante_baja', entity: 'user', entityId: u.id, before: { status: u.status }, after: { status: STATUS.INACTIVO, motivo: m, cronogramasAnulados: anulados } });
    return { item: vistaRep(out), cronogramasAnulados: anulados };
  }
  /** Reactivar: vuelve a entrar con una contraseña temporal nueva. Su zona se revisa de nuevo al editarla. */
  async function reactivar(actor, id) {
    permitir(actor);
    const u = await representante(id);
    if (u.status === STATUS.ACTIVO) throw new HttpError(409, 'Este representante ya está activo.');
    if (u.status !== STATUS.INACTIVO) throw new HttpError(409, 'Solo se reactivan representantes dados de baja.');
    if ((await bajasDefinitivas()).has(u.id)) throw new HttpError(409, 'Este representante fue reemplazado: su baja es definitiva.');
    await store.updateUser(u.id, { status: STATUS.ACTIVO });
    await store.addAudit({ actorId: actor.id, action: 'representante_reactivado', entity: 'user', entityId: u.id, before: { status: u.status }, after: { status: STATUS.ACTIVO } });
    const cred = await restablecerClave(actor, u.id);
    return { item: vistaRep(await store.findUserById(u.id)), ...cred };
  }
  // ------------------------------------------------------------ reemplazar a un representante que ya no trabaja
  // Lo que es del trabajo de la zona pasa al nuevo. Lo que es de la persona (pagos, viáticos, presupuestos, noches fuera,
  // cuenta de banco, vehículo propio, vacaciones, notificaciones) se queda con la persona: un pago no se reasigna a quien
  // no lo recibió. La cuenta vieja queda de baja definitiva: no entra, no sale en las listas y no se puede reactivar.
  // Pasan al nuevo: zona y cartera, plan de ruta, plan de días, metas, equipo del territorio, recetas, operativos, pedidos,
  // eventos del calendario y los días de cronograma que todavía no se trabajaron. Las jornadas ya hechas llevan viáticos
  // de la persona: se quedan con ella (siguen contando en el historial de la zona).
  const PASAN = [
    ['planesRuta', 'representanteId'], ['recetas', 'promotoraId'], ['operativos', 'promotoraId'], ['pedidos', 'vendedorId'], ['calendario', 'responsableId'],
  ];
  const UNO_POR_PERSONA = ['planDias', 'metasRepresentante', 'perfiles'];
  const TEMPORAL = /^Representante temporal\b/;
  async function bajasDefinitivas() { return data ? new Set((await data.list('configuracion', { clave: 'baja_definitiva' })).map((x) => x.valor?.usuarioId)) : new Set(); }
  async function reemplazar(actor, viejoId, input = {}) {
    if (!(actor?.status === STATUS.ACTIVO && actor.role === 'administrador')) throw new HttpError(403, 'Solo la administración reemplaza representantes.');
    const viejo = await representante(viejoId);
    if ((await bajasDefinitivas()).has(viejo.id)) throw new HttpError(409, 'Este representante ya fue reemplazado.');
    const m = normalizeName(input.motivo) || 'Ya no trabaja en la empresa';
    let nuevo; let cred = null;
    if (input.nuevoId) {
      nuevo = await representante(String(input.nuevoId));
      if (nuevo.id === viejo.id) throw new HttpError(422, 'Revisa los campos marcados.', { nuevoId: 'Elige a otra persona.' });
      if (nuevo.status !== STATUS.ACTIVO) throw new HttpError(422, 'Revisa los campos marcados.', { nuevoId: 'Ese representante no está activo.' });
    } else {
      // Cuenta temporal: usuario y contraseña automáticos. Al entrar escribe su nombre, su correo y su contraseña.
      const zonaVieja = (await data.list('zonas', { representanteId: viejo.id }))[0];
      const prov = zonaVieja?.provincias?.[0] ?? '';
      const nombre = normalizeName(input.nombre);
      const usuario = await usuarioLibre(`rep${sinTilde(prov).replace(/[^a-z]/g, '').slice(0, 16)}` || 'rep');
      const ini = await claveInicial();
      nuevo = await store.createUser({ fullName: nombre.length >= 3 ? nombre : `Representante temporal${prov ? ` ${prov}` : ''}`, email: null, phone: null, role: 'representante', position: viejo.position,
        username: usuario, debeCambiarClave: true, passwordHash: ini.passwordHash, status: STATUS.ACTIVO });
      cred = credenciales(usuario, ini);
      await store.addAudit({ actorId: actor.id, action: 'representante_creado', entity: 'user', entityId: nuevo.id, after: { usuario, posicion: nuevo.position, temporal: true, reemplazaA: viejo.id } });
    }
    const movido = {}; const suma = (k, n = 1) => { movido[k] = (movido[k] ?? 0) + n; };
    // Zona y cartera: si el nuevo ya tenía zona, se suman (provincias, municipios, médicos y farmacias).
    const zv = (await data.list('zonas', { representanteId: viejo.id }))[0];
    if (zv) {
      const zn = (await data.list('zonas', { representanteId: nuevo.id }))[0];
      if (!zn) { await data.update('zonas', zv.id, { representanteId: nuevo.id, actualizadoPor: actor.id }); suma('zonas'); }
      else {
        const unicos = (xs, k) => xs.filter((c, i, a) => a.findIndex((d) => k(d) === k(c)) === i);
        await data.update('zonas', zn.id, {
          provincias: [...new Set([...(zn.provincias ?? []), ...(zv.provincias ?? [])])], municipios: { ...(zv.municipios ?? {}), ...(zn.municipios ?? {}) },
          cartera: { ...(zv.cartera ?? {}), ...(zn.cartera ?? {}), medicos: unicos([...(zn.cartera?.medicos ?? []), ...(zv.cartera?.medicos ?? [])], (d) => d.medicoId),
            farmacias: unicos([...(zn.cartera?.farmacias ?? []), ...(zv.cartera?.farmacias ?? [])], (d) => d.farmaciaId ?? d.id) }, actualizadoPor: actor.id });
        await data.remove('zonas', zv.id); suma('zonas');
      }
    }
    for (const [col, campo] of PASAN) for (const x of await data.list(col, { [campo]: viejo.id })) { await data.update(col, x.id, { [campo]: nuevo.id }); suma(col); }
    for (const col of UNO_POR_PERSONA) {
      const x = (await data.list(col, { representanteId: viejo.id }))[0];
      if (!x || (await data.list(col, { representanteId: nuevo.id })).length) continue;
      if (col === 'perfiles') { const { id, createdAt, updatedAt, ...resto } = x; await data.insert('perfiles', { ...resto, representanteId: nuevo.id }); suma('perfiles'); continue; } // la persona conserva el suyo
      await data.update(col, x.id, { representanteId: nuevo.id }); suma(col);
    }
    // Equipo del territorio: el nuevo entra donde estaba el anterior.
    for (const x of await data.list('territorioEquipo', { representanteId: viejo.id })) {
      if (!x.activo) continue;
      const ya = (await data.list('territorioEquipo', { territorioId: x.territorioId, representanteId: nuevo.id })).some((y) => y.activo);
      await data.update('territorioEquipo', x.id, { activo: false, hasta: new Date().toISOString().slice(0, 10), motivo: `Reemplazado por ${nuevo.fullName}`, quitadoPor: actor.id });
      if (!ya) { await data.insert('territorioEquipo', { territorioId: x.territorioId, representanteId: nuevo.id, activo: true, desde: new Date().toISOString().slice(0, 10), agregadoPor: actor.id }); suma('territorioEquipo'); }
    }
    // Cronograma: pasan los días de hoy en adelante que no tienen jornada y que el nuevo tiene libres.
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' });
    const js = await data.list('jornadas', { representanteId: viejo.id });
    const ocupados = new Set((await data.list('cronogramas', { representanteId: nuevo.id })).filter((c) => c.estado === 'aprobado').map((c) => c.fecha));
    for (const c of await data.list('cronogramas', { representanteId: viejo.id })) {
      if (c.fecha < hoy || js.some((j) => j.cronogramaId === c.id && j.estado !== 'cancelada')) continue;
      if (c.estado === 'aprobado' && ocupados.has(c.fecha)) continue;
      await data.update('cronogramas', c.id, { representanteId: nuevo.id }); suma('cronogramas');
    }
    const perfilCopiado = Boolean(movido.perfiles);
    await store.updateUser(viejo.id, { status: STATUS.INACTIVO });
    await data.insert('configuracion', { clave: 'baja_definitiva', valor: { usuarioId: viejo.id, reemplazo: nuevo.id, motivo: m, fecha: new Date().toISOString() }, actualizadoPor: actor.id });
    await store.addAudit({ actorId: actor.id, action: 'representante_reemplazado', entity: 'user', entityId: viejo.id, before: { status: viejo.status, nombre: viejo.fullName }, after: { status: STATUS.INACTIVO, definitiva: true, motivo: m, nuevo: { id: nuevo.id, nombre: nuevo.fullName }, movido, perfilCopiado } });
    notificar?.(nuevo.id, { tipo: 'zona', titulo: 'Tienes una zona asignada', texto: `Recibiste la zona y el historial de ${viejo.fullName}.`, enlace: '#inicio' })?.catch?.(() => {});
    return { anterior: { id: viejo.id, nombre: viejo.fullName }, nuevo: { id: nuevo.id, nombre: nuevo.fullName, posicion: nuevo.position, usuario: nuevo.username ?? null, temporal: Boolean(cred) }, movido, perfilCopiado, ...(cred ?? {}) };
  }
  /** Representantes activos para elegir como reemplazo (sin el que se va). */
  async function candidatos(actor, viejoId) {
    if (!(actor?.status === STATUS.ACTIVO && actor.role === 'administrador')) throw new HttpError(403, 'Solo la administración reemplaza representantes.');
    return (await store.listUsersByStatus(STATUS.ACTIVO)).filter((u) => u.role === 'representante' && u.id !== viejoId)
      .map((u) => ({ id: u.id, fullName: u.fullName, position: u.position ?? null, username: u.username ?? null })).sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
  }

  // ------------------------------------------------------------ importar desde el paquete de viáticos (Excel)
  /**
   * Lee un Excel con columnas "Representante", "Posición", "Días fuera de la zona" y "Días en la zona"
   * (una fila por representante; las filas de totales sin nombre se ignoran). Solo toma esos datos:
   * ni salario ni montos. Crea la cuenta (usuario + contraseña inicial) y guarda su plan de días.
   * La zona y la residencia se asignan después en su ficha. Sin `confirmar` solo muestra la vista previa.
   */
  async function importarPaquete(actor, { archivo, nombre: nombreArchivo, confirmar = false } = {}) {
    permitir(actor);
    let buf;
    try { buf = Buffer.from(String(archivo ?? ''), 'base64'); } catch { buf = Buffer.alloc(0); }
    if (!buf.length) throw new HttpError(422, 'Elige un archivo.', { archivo: 'Elige un archivo .xlsx o .csv.' });
    if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'El archivo no puede pasar de 8 MB.', { archivo: 'Archivo demasiado grande.' });
    let crudas;
    try { crudas = leerFilas(buf, nombreArchivo); } catch (err) { throw new HttpError(422, 'Revisa el archivo.', { archivo: err.message }); }
    const iEnc = crudas.findIndex((f) => f.celdas.some((c) => claveCol(c) === 'representante') && f.celdas.some((c) => /^posicion|^cargo/.test(claveCol(c))));
    if (iEnc < 0) throw new HttpError(422, 'Revisa el archivo.', { archivo: 'No encontramos la fila con los títulos "Representante" y "Posición".' });
    const enc = crudas[iEnc].celdas.map((c) => claveCol(c));
    const col = (re) => enc.findIndex((c) => re.test(c ?? ''));
    const cN = col(/^representante$/); const cP = col(/^(posicion|cargo)$/);
    const cF = col(/^dias fuera/); const cD = col(/^dias (en|dentro)/);
    if (cF < 0 || cD < 0) throw new HttpError(422, 'Revisa el archivo.', { archivo: 'Faltan las columnas "Días fuera de la zona" y "Días en la zona".' });
    const existentes = (await store.listUsers()).filter((u) => u.role === 'representante');
    const porNombre = new Map(existentes.map((u) => [sinTilde(normalizeName(u.fullName)), u]));
    const vistos = new Map(); const filas = [];
    for (const f of crudas.slice(iEnc + 1)) {
      if (/estado de resultados|resumen/i.test(f.celdas[0] ?? '')) break;
      const crudo = String(f.celdas[cN] ?? '');
      if (!crudo.trim() || /^[\d.,\s-]+$/.test(crudo)) continue; // filas de totales
      const e = []; const avisos = [];
      const completo = normalizeName(crudo.replace(/\.+\s*$/, '').replace(/\s+/g, ' '));
      const [nom, ...resto] = completo.split(' ');
      const apellido = resto.join(' ');
      if (!apellido) avisos.push('Solo tiene un nombre: agrega el apellido después en "Editar datos".');
      const cargo = sinTilde(f.celdas[cP]);
      const posicion = POSITIONS.find((p) => sinTilde(p) === cargo) ?? (cargo === 'promotor' ? 'Promotora' : null);
      if (!posicion) e.push(`Posición "${f.celdas[cP] ?? ''}" no válida. Usa: ${POSITIONS.join(', ')}.`);
      const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return String(v ?? '').trim() === '' ? 0 : n; };
      const fuera = num(f.celdas[cF]); const dentro = num(f.celdas[cD]);
      if (!Number.isInteger(fuera) || fuera < 0 || fuera > 31) e.push('Los días fuera de la zona deben ser un número entero de 0 a 31.');
      if (!Number.isInteger(dentro) || dentro < 0 || dentro > 31) e.push('Los días en la zona deben ser un número entero de 0 a 31.');
      if (!e.length && dentro + fuera > 23) avisos.push(`Suma ${dentro + fuera} días: más que los días laborables de un mes (lunes a viernes son 20 a 23). Revisa si es correcto.`);
      if (!e.length && dentro + fuera === 0) avisos.push('No tiene días en el plan.');
      const k = sinTilde(completo);
      if (vistos.has(k)) e.push(`Repetido en la fila ${vistos.get(k)}.`); else vistos.set(k, f.num);
      const actual = porNombre.get(k) ?? null;
      if (actual && posicion && actual.position !== posicion) avisos.push(`Ya existe como ${actual.position}; no se cambia su posición aquí.`);
      filas.push({ fila: f.num, nombre: completo, primerNombre: nom, apellido, posicion, diasDentro: dentro, diasFuera: fuera, accion: e.length ? 'error' : actual ? 'ya existe: actualizar días' : 'crear cuenta', actual, errores: e, avisos });
    }
    if (!filas.length) throw new HttpError(422, 'Revisa el archivo.', { archivo: 'No encontramos representantes debajo de los títulos.' });
    const vista = filas.map(({ actual, primerNombre, ...x }) => ({ ...x, existeId: actual?.id ?? null }));
    const errores = filas.filter((x) => x.errores.length);
    if (!confirmar) return { total: filas.length, filas: vista, errores: errores.length, guardado: false };
    if (errores.length) throw new HttpError(422, `Hay ${errores.length} fila(s) con errores. Corrígelas y vuelve a subir el archivo.`, { archivo: 'Hay filas con errores.' });
    const creados = [];
    for (const x of filas) {
      let u = x.actual; let cred = null;
      if (!u) {
        const usuario = await usuarioLibre(usuarioBase(x.primerNombre, x.apellido));
        const ini = await claveInicial();
        u = await store.createUser({ fullName: x.nombre, email: null, phone: null, role: 'representante', position: x.posicion, username: usuario, debeCambiarClave: true, passwordHash: ini.passwordHash, status: STATUS.ACTIVO });
        await store.addAudit({ actorId: actor.id, action: 'representante_creado', entity: 'user', entityId: u.id, after: { usuario, posicion: x.posicion, fuente: 'excel' } });
        cred = credenciales(usuario, ini);
      }
      const [plan] = await data.list('planDias', { representanteId: u.id });
      const valor = { diasDentro: x.diasDentro, diasFuera: x.diasFuera, fuente: nombreArchivo ? String(nombreArchivo).slice(0, 120) : 'excel', actualizadoPor: actor.id };
      if (plan) await data.update('planDias', plan.id, valor); else await data.insert('planDias', { representanteId: u.id, ...valor });
      creados.push({ id: u.id, nombre: u.fullName, posicion: u.position, diasDentro: x.diasDentro, diasFuera: x.diasFuera, nuevo: !x.actual, usuario: cred?.usuario ?? u.username ?? null, claveTemporal: cred?.claveTemporal ?? null, claveInicialGlobal: cred?.claveInicialGlobal ?? null });
    }
    await store.addAudit({ actorId: actor.id, action: 'importacion', entity: 'representantes_paquete', entityId: nombreArchivo ?? 'excel', after: { total: creados.length, nuevos: creados.filter((c) => c.nuevo).length } });
    return { total: creados.length, guardado: true, items: creados };
  }
  /** Plan de días (en zona / fuera) del representante, si se cargó. */
  async function planDias(actor, id) {
    permitir(actor);
    const [p] = await data.list('planDias', { representanteId: id });
    return p ? { diasDentro: Number(p.diasDentro), diasFuera: Number(p.diasFuera), fuente: p.fuente ?? null, actualizado: p.updatedAt ?? p.createdAt ?? null } : null;
  }

  /** Días en zona y fuera de todos los representantes en un solo pedido. */
  async function planesDias(actor) {
    permitir(actor);
    return (await data.list('planDias')).map((p) => ({ representanteId: p.representanteId, diasDentro: Number(p.diasDentro), diasFuera: Number(p.diasFuera), fuente: p.fuente ?? null, actualizado: p.updatedAt ?? p.createdAt ?? null }));
  }

  return { alta, restablecerClave, editar, baja, reactivar, reemplazar, candidatos, bajasDefinitivas, TEMPORAL, verClaveInicial, guardarClaveInicial, importarPaquete, planDias, planesDias, claveInicial, credenciales, usuarioLibre };
}
