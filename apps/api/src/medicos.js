// Registro de médicos: a mano, desde un documento (plantilla de Excel, o PDF/foto leído con IA)
// y automático desde Google Maps. Cada médico queda ligado, si se sabe, al establecimiento donde labora:
// la provincia y el municipio salen de ahí. No se duplica: se compara por id de Google, teléfono y
// nombre dentro del municipio; si ya existe, solo se completan los datos que le faltan.
import { AuthError as HttpError } from './auth.js';
import { normalizeName } from './validation.js';
import { telefonoRD } from './comercial.js';
import { provinciaOficial, municipioOficial } from './territorio.js';
import { leerHoja } from './hojas.js';
import { emparejar } from './ventas.js';
import { buscadorMedicos, claveMedico } from './aportes-importar.js';

export const ESPECIALIDADES = Object.freeze([
  'Medicina general', 'Medicina familiar', 'Medicina interna', 'Pediatría', 'Ginecología y obstetricia', 'Cardiología', 'Neumología',
  'Gastroenterología', 'Endocrinología', 'Neurología', 'Psiquiatría', 'Dermatología', 'Otorrinolaringología', 'Oftalmología',
  'Urología', 'Nefrología', 'Ortopedia y traumatología', 'Reumatología', 'Alergología e inmunología', 'Infectología',
  'Geriatría', 'Cirugía general', 'Oncología', 'Hematología', 'Odontología', 'Fisiatría', 'Emergenciología',
]);
export const TIPOS_APORTE = Object.freeze(['anual', 'mensual', 'rango']);
/** Palabra en el nombre de Google o del documento → especialidad. */
const PISTAS = [
  [/emergenci[oó]log|medicina de emergencia/i, 'Emergenciología'], [/pediatr/i, 'Pediatría'], [/ginec|obstet/i, 'Ginecología y obstetricia'], [/cardi[oó]/i, 'Cardiología'], [/neum[oó]|pulmon/i, 'Neumología'],
  [/gastro/i, 'Gastroenterología'], [/endocrin|diabet/i, 'Endocrinología'], [/neur[oó]l/i, 'Neurología'], [/psiquiatr/i, 'Psiquiatría'],
  [/dermat/i, 'Dermatología'], [/otorrino|\borl\b/i, 'Otorrinolaringología'], [/oftalm/i, 'Oftalmología'], [/urol[oó]/i, 'Urología'],
  [/nefr[oó]/i, 'Nefrología'], [/ortoped|traumat/i, 'Ortopedia y traumatología'], [/reumat/i, 'Reumatología'], [/alerg/i, 'Alergología e inmunología'],
  [/infect/i, 'Infectología'], [/geriatr/i, 'Geriatría'], [/onc[oó]l/i, 'Oncología'], [/hemat[oó]l/i, 'Hematología'], [/odont|dentist/i, 'Odontología'],
  [/internist|medicina interna/i, 'Medicina interna'], [/familiar/i, 'Medicina familiar'], [/cirujan|cirug/i, 'Cirugía general'], [/fisiatr/i, 'Fisiatría'],
  [/medicina general|m[eé]dico general/i, 'Medicina general'],
];
export const POR_CONFIRMAR = 'Por confirmar';
const NO_PERSONA = /\b(cl[ií]nica|centro|hospital|farmacia|laboratorio|policl[ií]nica|unap|instituto|grupo|consultorios|servicios|s\.?r\.?l|cdd|diagn[oó]stic|emergencia|ambulancia|seguro|ars)\b/i;

export function especialidadDe(texto) {
  const t = String(texto ?? '');
  const exacta = ESPECIALIDADES.find((e) => e.toLowerCase() === t.trim().toLowerCase());
  if (exacta) return exacta;
  return PISTAS.find(([re]) => re.test(t))?.[1] ?? null;
}
/** "Dra. Ana Pérez - Pediatra" → { nombre: 'Ana Pérez', especialidad: 'Pediatría' }. */
export function limpiarNombre(crudo) {
  const t = String(crudo ?? '').replace(/\s+/g, ' ').trim();
  const [parte, ...resto] = t.split(/\s*[,|]\s|\s[-–]\s|\s\(/);
  const nombre = normalizeName(parte.replace(/^(dr|dra|doctor|doctora|lic|licda)\.?\s+/i, '').replace(/\)$/, ''));
  return { nombre, especialidad: especialidadDe(t) ?? (resto.length ? especialidadDe(resto.join(' ')) : null) };
}
/** En Google, "médicos" trae también clínicas y centros: solo se queda lo que parece una persona. */
export function pareceMedico(nombre) {
  const t = String(nombre ?? '');
  if (NO_PERSONA.test(t)) return false;
  return /^(dr|dra|doctor|doctora)\.?\s/i.test(t) || Boolean(especialidadDe(t)) || /\b(md|m\.d\.)\b/i.test(t);
}
/**
 * Matrícula (exequátur) en una sola forma para comparar: sin espacios ni ceros a la izquierda.
 * "0000000206-91" → "206-91"; "000078126" → "78126". Devuelve null si está vacía y false si no es válida.
 */
export function normalizarMatricula(texto) {
  const t = String(texto ?? '').replace(/\s+/g, '').replace(/[‐-―]/g, '-');
  if (!t) return null;
  if (!/^\d[\d-]*\d$|^\d$/.test(t) || /--/.test(t)) return false;
  const n = t.replace(/^0+(?=\d)/, '');
  return n.replace(/\D/g, '').length >= 3 && n.length <= 20 ? n : false;
}
/** Redes en forma de enlace. Acepta "@usuario", "instagram.com/usuario" o el enlace completo. */
export function redesDe({ instagram, facebook, web } = {}) {
  const out = {};
  const limpio = (v) => String(v ?? '').trim();
  const usuario = (v) => limpio(v).replace(/^@/, '').replace(/^https?:\/\/(www\.)?/i, '').replace(/^(instagram\.com|facebook\.com|fb\.com)\//i, '').replace(/[/?#].*$/, '');
  for (const [k, v] of [['instagram', instagram], ['facebook', facebook], ['web', web]]) {
    const t = limpio(v); if (!t) continue;
    if (k === 'web') {
      if (/instagram\.com/i.test(t)) out.instagram ??= `https://instagram.com/${usuario(t)}`;
      else if (/facebook\.com|fb\.com/i.test(t)) out.facebook ??= `https://facebook.com/${usuario(t)}`;
      else if (/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(t)) out.web = /^https?:\/\//i.test(t) ? t : `https://${t}`;
      continue;
    }
    const u = usuario(t);
    if (/^[\w.]{2,60}$/.test(u)) out[k] = `https://${k === 'instagram' ? 'instagram.com' : 'facebook.com'}/${u}`;
  }
  return out;
}
const sinTilde = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const distanciaM = (a, b) => {
  const R = 6371000; const r = (x) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat); const dLng = r(b.lng - a.lng);
  return 2 * R * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2));
};

export function createMedicos({ data, audit, lector, users }) {
  const activo = (u) => u?.status === 'activo';
  const GESTION = ['administrador', 'gerencia'];
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (f) => { throw new HttpError(422, 'Revisa los campos marcados.', f); };
  // Las dependientes y todos los representantes también registran: así el médico de un voucher o una receta
// se agrega una vez y después solo se elige.
  const puedeRegistrar = (u) => activo(u) && (GESTION.includes(u.role) || ['supervisor', 'representante', 'dependiente', 'medico'].includes(u.role));
  /** Provincia y municipio cuando no se dicen: los de la farmacia de la dependiente o los del operativo. */
  async function ubicacionPorDefecto(actor, input) {
    if (input.operativoId) {
      const o = await data.get('operativos', String(input.operativoId));
      if (o && (o.promotoraId === actor.id || GESTION.includes(actor.role) || actor.role === 'supervisor')) return { provincia: o.provincia, municipio: o.municipio };
    }
    const depId = actor.role === 'dependiente' ? actor.id : input.dependienteId ? String(input.dependienteId) : null;
    if (depId && users) {
      const d = actor.id === depId ? actor : await users.findUserById(depId);
      const f = d?.farmaciaId ? await data.get('farmacias', d.farmaciaId) : null;
      if (f) return { provincia: f.provincia, municipio: f.municipio };
    }
    return null;
  }

  /** Establecimiento donde labora: por id, o por cercanía (≤ 150 m) / nombre en la dirección cuando viene de Google. */
  function centroDe(establecimientos, { establecimientoId, lat, lng, direccion, municipio, nombreCentro }) {
    if (establecimientoId) return establecimientos.find((x) => x.id === establecimientoId) ?? null;
    const delMun = establecimientos.filter((x) => !municipio || x.municipio === municipio);
    if (lat != null && lng != null) {
      const cerca = delMun.filter((x) => x.lat != null && x.lng != null).map((x) => ({ x, d: distanciaM({ lat, lng }, { lat: Number(x.lat), lng: Number(x.lng) }) })).filter((y) => y.d <= 150).sort((a, b) => a.d - b.d)[0];
      if (cerca) return cerca.x;
    }
    const dir = sinTilde(direccion);
    if (dir) { const x = delMun.find((e) => e.nombre.length > 5 && dir.includes(sinTilde(e.nombre))); if (x) return x; }
    if (nombreCentro) return emparejar(nombreCentro, delMun.length ? delMun : establecimientos, (e) => e.nombre).elegido;
    return null;
  }

  /**
   * Registra o completa un médico. Devuelve { item, accion: 'creado' | 'completado' | 'existente' }.
   * `fuente`: manual, google, documento, ia o receta.
   */
  async function registrar(actor, input = {}, { fuente = 'manual', google = null, establecimientos: ests } = {}) {
    permitir(puedeRegistrar(actor), 'No tienes permiso para registrar médicos.');
    const e = {};
    if (!input.provincia && !input.establecimientoId && !google) {
      const u = await ubicacionPorDefecto(actor, input);
      if (u) input = { ...input, ...u };
    }
    if (input.apellido) input = { ...input, nombre: `${normalizeName(input.nombre)} ${normalizeName(input.apellido)}` };
    const establecimientos = ests ?? await data.list('establecimientos');
    const limpio = limpiarNombre(input.nombre ?? google?.nombre);
    const nombre = limpio.nombre;
    if (!nombre || nombre.length < 3) e.nombre = 'Escribe el nombre del médico.';
    let especialidad = normalizeName(input.especialidad) ? especialidadDe(input.especialidad) ?? normalizeName(input.especialidad) : limpio.especialidad;
    if (!especialidad) { if (fuente === 'manual') e.especialidad = 'Elige la especialidad.'; else especialidad = POR_CONFIRMAR; }
    const est = centroDe(establecimientos, { establecimientoId: input.establecimientoId ? String(input.establecimientoId) : null, lat: google?.lat, lng: google?.lng, direccion: google?.direccion, municipio: input.municipio, nombreCentro: input.centro });
    if (input.establecimientoId && !est) e.establecimientoId = 'Ese establecimiento no existe.';
    const provincia = est?.provincia ?? provinciaOficial(input.provincia);
    const municipio = est?.municipio ?? (provincia ? municipioOficial(provincia, input.municipio) : null);
    if (!provincia) e.provincia = 'Elige el establecimiento donde labora, o la provincia.';
    else if (!municipio) e.municipio = 'Elige el municipio.';
    const telIn = input.telefono ?? google?.telefono;
    const telefono = telIn ? telefonoRD(telIn) : null;
    if (telIn && !telefono && fuente === 'manual') e.telefono = 'Escribe un teléfono dominicano de 10 dígitos (809, 829 u 849).';
    const redes = redesDe({ instagram: input.instagram ?? input.redes?.instagram, facebook: input.facebook ?? input.redes?.facebook, web: input.web ?? input.redes?.web ?? google?.web });
    if (Object.keys(e).length) invalido(e);
    const datos = {
      nombre, especialidad, centro: est?.nombre ?? (normalizeName(input.centro) || null), establecimientoId: est?.id ?? null, provincia, municipio, telefono, redes,
      direccion: normalizeName(input.direccion ?? google?.direccion) || null, lat: google?.lat ?? null, lng: google?.lng ?? null, placeId: google?.placeId ?? null,
    };
    // ¿Ya existe? Por id de Google, por teléfono o por nombre en el mismo municipio.
    const todos = await data.list('medicos');
    const dup = (datos.placeId && todos.find((m) => m.placeId === datos.placeId))
      || (telefono && todos.find((m) => m.telefono === telefono && sinTilde(m.nombre) === sinTilde(nombre)))
      || todos.find((m) => sinTilde(m.nombre) === sinTilde(nombre) && sinTilde(m.municipio) === sinTilde(municipio));
    if (dup) {
      const patch = {};
      for (const k of ['telefono', 'establecimientoId', 'centro', 'direccion', 'lat', 'lng', 'placeId']) if (!dup[k] && datos[k] != null) patch[k] = datos[k];
      if ((!dup.especialidad || dup.especialidad === POR_CONFIRMAR) && especialidad !== POR_CONFIRMAR) patch.especialidad = especialidad;
      const r = { ...(dup.redes ?? {}) }; let nuevasRedes = false;
      for (const [k, v] of Object.entries(redes)) if (!r[k]) { r[k] = v; nuevasRedes = true; }
      if (nuevasRedes) patch.redes = r;
      if (!Object.keys(patch).length) return { item: dup, accion: 'existente' };
      const out = await data.update('medicos', dup.id, patch);
      await audit({ actorId: actor.id, action: 'medico_completado', entity: 'medico', entityId: dup.id, after: { campos: Object.keys(patch), fuente } });
      return { item: out, accion: 'completado' };
    }
    // Lo que registra la gerencia queda validado; lo de Google sin especialidad clara y lo del equipo, pendiente.
    const estado = GESTION.includes(actor.role) && especialidad !== POR_CONFIRMAR ? 'validado' : 'pendiente';
    const m = await data.insert('medicos', { ...datos, estado, fuente, creadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'medico_creado', entity: 'medico', entityId: m.id, after: { nombre, especialidad, municipio, fuente } });
    return { item: m, accion: 'creado' };
  }

  // ---- Médico con cuenta: registro, perfil y lugares de trabajo ----
  const TIPOS_TRABAJO = ['hospital', 'clinica', 'consultorio', 'diagnostico', 'cpn', 'unap'];
  /** Lugares para el registro del médico: clínicas, hospitales y consultorios de las provincias y municipios elegidos. */
  async function lugaresParaRegistro({ provincias = [], municipios = [] } = {}) {
    const ps = new Set(provincias); const ms = new Set(municipios);
    return (await data.list('establecimientos')).filter((x) => x.estado !== 'inactivo' && TIPOS_TRABAJO.includes(x.tipo) && (!ps.size || ps.has(x.provincia)) && (!ms.size || ms.has(x.municipio)))
      .sort((a, b) => a.municipio.localeCompare(b.municipio, 'es') || a.nombre.localeCompare(b.nombre, 'es'))
      .map((x) => ({ id: x.id, nombre: x.nombre, tipo: x.tipo, provincia: x.provincia, municipio: x.municipio }));
  }
  /** Revisa especialidad y lugares. lugares: [{ establecimientoId }] o [{ nombre, tipo, provincia, municipio }] si no está en la lista. */
  async function validarRegistro(input = {}) {
    const e = {};
    const especialidad = ESPECIALIDADES.find((x) => x.toLowerCase() === String(input.especialidad ?? '').trim().toLowerCase());
    if (!especialidad || especialidad === POR_CONFIRMAR) e.especialidad = 'Elige tu especialidad.';
    const lista = Array.isArray(input.lugares) ? input.lugares.slice(0, 20) : [];
    const lugares = [];
    for (const [i, l] of lista.entries()) {
      if (l?.establecimientoId) {
        const x = await data.get('establecimientos', String(l.establecimientoId));
        if (!x || x.estado === 'inactivo') { e[`lugares.${i}`] = 'Ese lugar ya no está en la lista.'; continue; }
        if (!lugares.some((y) => y.establecimientoId === x.id)) lugares.push({ establecimientoId: x.id, nombre: x.nombre, tipo: x.tipo, provincia: x.provincia, municipio: x.municipio });
      } else {
        const nombre = normalizeName(l?.nombre);
        const tipo = TIPOS_TRABAJO.includes(l?.tipo) ? l.tipo : 'clinica';
        if (nombre.length < 3) { e[`lugares.${i}`] = 'Escribe el nombre del lugar donde trabajas.'; continue; }
        const prov = provinciaOficial(l?.provincia); const mun = prov && municipioOficial(prov, l?.municipio);
        if (!mun) { e[`lugares.${i}`] = 'Elige la provincia y el municipio de ese lugar.'; continue; }
        lugares.push({ nuevo: true, nombre, tipo, provincia: prov, municipio: mun });
      }
    }
    if (!lugares.length && !Object.keys(e).some((k) => k.startsWith('lugares.'))) e.lugares = 'Elige al menos un lugar donde trabajas.';
    const aporte = String(input.aporteTipo ?? '').trim().toLowerCase();
    if (!TIPOS_APORTE.includes(aporte)) e.aporteTipo = 'Elige el tipo de aporte: anual, mensual o por rango.';
    return Object.keys(e).length ? { errores: e } : { datos: { especialidad, lugares, aporteSolicitado: aporte } };
  }
  /** Al registrarse: crea los lugares nuevos (pendientes) y su ficha de médico ligada a la cuenta, o la liga a una que ya existía. */
  /**
   * La ficha que ya existía para un médico que se registra (importada del portal anterior o creada por el equipo):
   * mismo nombre (en cualquier orden, con o sin título) y sin cuenta en el portal. Si su municipio se conoce, debe
   * coincidir con uno de los lugares que escribió; si hay dos posibles, no se une (lo resuelve la cuenta de banco).
   */
  function fichaPrevia(lista, nombre, munis) {
    const libres = lista.filter((m) => !m.usuarioId && m.estado !== 'inactivo' && !m.fusionadoCon);
    const { x } = buscadorMedicos(libres)(nombre);
    if (!x) return null;
    const sinLugar = !x.municipio || x.municipio === POR_CONFIRMAR || x.municipio === 'Por confirmar';
    return sinLugar || munis.has(x.municipio) ? x : null;
  }

  /**
   * El médico registrado guarda su cuenta de banco. Si esa cuenta ya estaba en otra ficha sin cuenta en el portal
   * (la base existente), es el mismo médico: su cuenta del portal pasa a la ficha original, que conserva sus aportes
   * e historial, y la ficha nueva queda inactiva y unida a la original. No se borra nada.
   */
  async function unirPorCuenta(actor, medicoId) {
    const nueva = await data.get('medicos', String(medicoId));
    if (!nueva?.usuarioId || actor?.role !== 'medico' || nueva.usuarioId !== actor.id) return null;
    const cuentas = await data.list('cuentasBanco');
    const mia = cuentas.find((c) => c.medicoId === nueva.id);
    if (!mia) return null;
    const otra = cuentas.find((c) => c.medicoId && c.medicoId !== nueva.id && c.numero === mia.numero && c.banco === mia.banco);
    if (!otra) return null;
    const original = await data.get('medicos', otra.medicoId);
    if (!original || original.usuarioId || original.fusionadoCon || original.estado === 'inactivo') return null;
    // Si la ficha nueva ya tiene aportes propios, no se une sola: lo revisa la gerencia.
    if ((await data.list('aporteParticipaciones', { medicoId: nueva.id })).length) return null;
    // El nombre también debe parecerse: la cuenta sola no basta si es de otra persona (p. ej. un familiar).
    const a = new Set(claveMedico(original.nombre).split(' ')); const b = claveMedico(nueva.nombre).split(' ').filter(Boolean);
    if (b.filter((w) => a.has(w)).length < Math.min(2, b.length)) return null;
    const lugares = nueva.lugares?.length ? nueva.lugares : original.lugares;
    const patch = { usuarioId: nueva.usuarioId, lugares, especialidad: nueva.especialidad && nueva.especialidad !== POR_CONFIRMAR ? nueva.especialidad : original.especialidad,
      aporteSolicitado: nueva.aporteSolicitado ?? original.aporteSolicitado ?? null,
      ...(nueva.establecimientoId ? { establecimientoId: nueva.establecimientoId, centro: nueva.centro, provincia: nueva.provincia, municipio: nueva.municipio } : {}),
      ...(nueva.tratamiento && !original.tratamiento ? { tratamiento: nueva.tratamiento } : {}) };
    await data.update('medicos', nueva.id, { usuarioId: null, estado: 'inactivo', fusionadoCon: original.id });
    const unida = await data.update('medicos', original.id, patch);
    // La cuenta más reciente (la que acaba de escribir) queda en la ficha original; la otra se desliga sin borrarse.
    await data.update('cuentasBanco', otra.id, { medicoId: null, actualizadoPor: actor.id });
    await data.update('cuentasBanco', mia.id, { medicoId: original.id, actualizadoPor: actor.id });
    for (const r of await data.list('recetas', { medicoId: nueva.id })) await data.update('recetas', r.id, { medicoId: original.id });
    await audit({ actorId: actor.id, action: 'medico_unido_por_cuenta', entity: 'medico', entityId: original.id, before: { duplicado: nueva.id }, after: { usuarioId: nueva.usuarioId } });
    return unida;
  }

  /**
   * Lugar de trabajo que escribió un médico ("No encuentro un lugar"): si ya existe uno con el mismo nombre en ese
   * municipio, se usa ese; si no, se crea pendiente de validar. Desde ese momento sale en la lista del registro.
   */
  const claveLugar = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9ñ]+/g, ' ').trim();
  async function lugarDeRegistro({ nombre, tipo, provincia, municipio }, creadoPor = null) {
    const k = claveLugar(nombre);
    const ya = (await data.list('establecimientos')).find((x) => x.estado !== 'inactivo' && x.provincia === provincia && x.municipio === municipio && claveLugar(x.nombre) === k);
    if (ya) return { x: ya, nuevo: false };
    const x = await data.insert('establecimientos', { nombre, tipo, provincia, municipio, estado: 'pendiente', fuente: 'registro', creadoPor });
    await audit({ actorId: creadoPor, action: 'establecimiento_desde_registro', entity: 'establecimiento', entityId: x.id, after: { nombre, tipo, provincia, municipio } });
    return { x, nuevo: true };
  }
  /** Público (registro de médicos): valida y guarda el lugar al tocar "Agregar este lugar". */
  async function agregarLugarPublico(input = {}) {
    const nombre = normalizeName(input.nombre);
    const tipo = TIPOS_TRABAJO.includes(input.tipo) ? input.tipo : 'clinica';
    const e = {};
    if (nombre.length < 3 || nombre.length > 120) e.nombre = 'Escribe el nombre del lugar.';
    const prov = provinciaOficial(input.provincia); const mun = prov && municipioOficial(prov, input.municipio);
    if (!mun) e.municipio = 'Elige la provincia y el municipio del lugar.';
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa el lugar.', e);
    const { x, nuevo } = await lugarDeRegistro({ nombre, tipo, provincia: prov, municipio: mun });
    return { item: { id: x.id, nombre: x.nombre, tipo: x.tipo, provincia: x.provincia, municipio: x.municipio }, nuevo };
  }
  async function crearDesdeRegistro(user, { especialidad, lugares, aporteSolicitado = null, sexo = null }) {
    const finales = [];
    for (const l of lugares) {
      if (!l.nuevo) { finales.push(l); continue; }
      // Un lugar nuevo que no se pueda guardar no debe tumbar el registro: la ficha (con su tipo de aporte) se crea igual,
      // y el médico lo agrega después en Mi perfil (28/12/2026: así se perdió el aporte elegido de algunos médicos).
      try {
        const { x } = await lugarDeRegistro(l, user.id);
        finales.push({ establecimientoId: x.id, nombre: x.nombre, tipo: x.tipo, provincia: x.provincia, municipio: x.municipio });
      } catch (e) { console.error('Lugar nuevo del registro no guardado:', e.message); }
    }
    const munis = new Set(finales.map((l) => l.municipio));
    const existente = fichaPrevia(await data.list('medicos'), user.fullName, munis);
    // Sin lugares (si el nuevo no se pudo guardar) no se borra el centro que la ficha ya tenía.
    const base = { especialidad, aporteSolicitado, usuarioId: user.id, ...(sexo === 'F' ? { tratamiento: 'Dra.' } : sexo === 'M' ? { tratamiento: 'Dr.' } : {}),
      ...(finales.length ? { lugares: finales, establecimientoId: finales[0].establecimientoId ?? null, centro: finales[0].nombre, provincia: finales[0].provincia, municipio: finales[0].municipio } : {}) };
    const m = existente ? await data.update('medicos', existente.id, base) : await data.insert('medicos', { nombre: limpiarNombre(user.fullName).nombre, ...base, estado: 'pendiente', fuente: 'registro', creadoPor: user.id });
    await audit({ actorId: user.id, action: existente ? 'medico_ligado_cuenta' : 'medico_registro', entity: 'medico', entityId: m.id, after: { especialidad, lugares: finales.length, aporteSolicitado } });
    return m;
  }
  /** Lo que la gerencia revisa al aprobar a un médico: nombre, especialidad y tipo de aporte. Se valida antes de decidir. */
  function validarDecision(input = {}) {
    const e = {}; const out = {};
    if (input.nombre != null && input.nombre !== '') { const n = normalizeName(input.nombre); if (n.length < 5 || n.length > 120) e.nombre = 'Escribe el nombre completo del médico.'; else out.nombre = n; }
    if (input.especialidad != null && input.especialidad !== '') {
      const x = ESPECIALIDADES.find((y) => y.toLowerCase() === String(input.especialidad).trim().toLowerCase());
      if (!x || x === POR_CONFIRMAR) e.especialidad = 'Elige la especialidad.'; else out.especialidad = x;
    }
    if (input.aporteTipo != null && input.aporteTipo !== '') { const t = String(input.aporteTipo).toLowerCase(); if (!TIPOS_APORTE.includes(t)) e.aporteTipo = 'Elige anual, mensual o por rango.'; else out.aporteConfirmado = t; }
    return Object.keys(e).length ? { errores: e } : { datos: out };
  }
  async function alDecidirCuenta(user, aprobado, cambios = {}) {
    const m = (await data.list('medicos')).find((x) => x.usuarioId === user.id);
    if (!m || !aprobado) return m ?? null;
    const patch = { ...(m.estado === 'pendiente' ? { estado: 'validado' } : {}), aporteConfirmado: cambios.aporteConfirmado ?? m.aporteSolicitado ?? null };
    if (cambios.especialidad) patch.especialidad = cambios.especialidad;
    if (cambios.nombre) patch.nombre = limpiarNombre(cambios.nombre).nombre;
    const out = await asegurarLugares(await data.update('medicos', m.id, patch));
    await audit({ actorId: cambios.actorId ?? null, action: 'medico_aporte_confirmado', entity: 'medico', entityId: m.id, before: { especialidad: m.especialidad, aporteSolicitado: m.aporteSolicitado ?? null }, after: { especialidad: out.especialidad, aporteConfirmado: out.aporteConfirmado } });
    return out;
  }
  /** Ficha del médico de una cuenta. */
  async function deCuenta(userId) { return (await data.list('medicos')).find((x) => x.usuarioId === userId) ?? null; }
  /**
   * Ficha sin lista de lugares pero con su centro (del catálogo, de Close-Up o de un registro antiguo): el centro pasa a ser
   * su lugar de trabajo, ligado al establecimiento de la base para que la gestión lo vea igual. Si el centro no está en la
   * base y se conoce su provincia y municipio, se agrega como pendiente (lo valida la gestión). Se guarda una sola vez.
   */
  async function asegurarLugares(m) {
    if (!m || (Array.isArray(m.lugares) && m.lugares.length) || (!m.establecimientoId && !String(m.centro ?? '').trim())) return m;
    const real = (v) => v && v !== POR_CONFIRMAR && v !== 'Por confirmar';
    let x = m.establecimientoId ? await data.get('establecimientos', String(m.establecimientoId)).catch(() => null) : null;
    if (!x && m.centro) {
      const k = claveLugar(m.centro);
      const mismos = (await data.list('establecimientos')).filter((e) => e.estado !== 'inactivo' && claveLugar(e.nombre) === k && (!real(m.provincia) || e.provincia === m.provincia) && (!real(m.municipio) || e.municipio === m.municipio));
      if (mismos.length === 1) [x] = mismos;
      else if (!mismos.length && real(m.provincia) && real(m.municipio)) {
        const tipo = /hospital/i.test(m.centro) ? 'hospital' : /consultorio/i.test(m.centro) ? 'consultorio' : 'clinica';
        try { ({ x } = await lugarDeRegistro({ nombre: normalizeName(m.centro), tipo, provincia: m.provincia, municipio: m.municipio }, m.usuarioId ?? null)); } catch (e) { console.error('Centro de la ficha no guardado como lugar:', e.message); }
      }
    }
    const lugar = x ? { establecimientoId: x.id, nombre: x.nombre, tipo: x.tipo, provincia: x.provincia, municipio: x.municipio }
      : { nombre: normalizeName(m.centro), provincia: m.provincia ?? POR_CONFIRMAR, municipio: m.municipio ?? POR_CONFIRMAR };
    const out = await data.update('medicos', m.id, { lugares: [lugar], ...(x ? { establecimientoId: x.id } : {}) });
    await audit({ actorId: m.usuarioId ?? null, action: 'medico_lugar_desde_centro', entity: 'medico', entityId: m.id, after: { lugar: lugar.nombre, establecimientoId: x?.id ?? null } });
    return out;
  }
  /** El médico cambia sus lugares de trabajo y su especialidad. */
  async function actualizarMiPerfil(actor, input = {}) {
    permitir(activo(actor) && actor.role === 'medico', 'Solo el médico cambia su perfil.');
    const m = await deCuenta(actor.id);
    if (!m) throw new HttpError(404, 'No encontramos tu ficha de médico.');
    // Si solo cambia sus lugares, una especialidad "Por confirmar" no lo frena: se queda como estaba.
    const valida = (x) => ESPECIALIDADES.some((y) => y !== POR_CONFIRMAR && y.toLowerCase() === String(x ?? '').trim().toLowerCase());
    const conservarEsp = input.especialidad === undefined && !valida(m.especialidad);
    const r = await validarRegistro({ especialidad: conservarEsp ? ESPECIALIDADES.find((y) => y !== POR_CONFIRMAR) : (input.especialidad ?? m.especialidad), lugares: input.lugares ?? m.lugares, aporteTipo: 'rango' });
    // El tipo de aporte no se cambia aquí (eso es una solicitud a la gerencia): solo especialidad, lugares y Dr./Dra.
    // Nunca sin lugar de trabajo (01/01/2027): para quitar el único, primero agrega otro o cámbialo.
    if (r.errores?.lugares) r.errores.lugares = 'Debes tener al menos un centro donde trabajas. Agrega otro o cámbialo antes de quitar este.';
    if (r.errores) invalido(r.errores);
    if (conservarEsp) r.datos.especialidad = m.especialidad;
    const finales = [];
    for (const l of r.datos.lugares) {
      if (!l.nuevo) { finales.push(l); continue; }
      const x = await data.insert('establecimientos', { nombre: l.nombre, tipo: l.tipo, provincia: l.provincia, municipio: l.municipio, estado: 'pendiente', fuente: 'manual', creadoPor: actor.id });
      finales.push({ establecimientoId: x.id, nombre: x.nombre, tipo: x.tipo, provincia: x.provincia, municipio: x.municipio });
    }
    if (input.tratamiento !== undefined && !['Dr.', 'Dra.'].includes(input.tratamiento)) invalido({ tratamiento: 'Elige Dr. o Dra.' });
    const out = await data.update('medicos', m.id, { ...(input.tratamiento !== undefined ? { tratamiento: input.tratamiento } : {}), especialidad: r.datos.especialidad, lugares: finales, establecimientoId: finales[0].establecimientoId, centro: finales[0].nombre, provincia: finales[0].provincia, municipio: finales[0].municipio });
    await audit({ actorId: actor.id, action: 'medico_perfil', entity: 'medico', entityId: m.id, before: { lugares: (m.lugares ?? []).map((l) => l.nombre) }, after: { especialidad: out.especialidad, lugares: finales.map((l) => l.nombre) } });
    return out;
  }

  async function editar(actor, id, input = {}) {
    permitir(activo(actor) && GESTION.includes(actor.role), 'Solo la administración o la gerencia editan médicos.');
    const m = await data.get('medicos', id);
    if (!m) throw new HttpError(404, 'El médico no existe.');
    const e = {}; const patch = {};
    if (input.nombre !== undefined) { const n = limpiarNombre(input.nombre).nombre; if (!n || n.length < 3) e.nombre = 'Escribe el nombre.'; else patch.nombre = n; }
    if (input.especialidad !== undefined) { const s = especialidadDe(input.especialidad) ?? normalizeName(input.especialidad); if (!s) e.especialidad = 'Elige la especialidad.'; else patch.especialidad = s; }
    if (input.establecimientoId !== undefined) {
      if (input.establecimientoId) {
        const est = await data.get('establecimientos', String(input.establecimientoId));
        if (!est) e.establecimientoId = 'Ese establecimiento no existe.';
        else Object.assign(patch, { establecimientoId: est.id, centro: est.nombre, provincia: est.provincia, municipio: est.municipio });
      } else Object.assign(patch, { establecimientoId: null });
    }
    if (input.telefono !== undefined) { const t = input.telefono ? telefonoRD(input.telefono) : null; if (input.telefono && !t) e.telefono = 'Teléfono dominicano de 10 dígitos.'; else patch.telefono = t; }
    if (input.instagram !== undefined || input.facebook !== undefined || input.web !== undefined) patch.redes = redesDe({ instagram: input.instagram, facebook: input.facebook, web: input.web });
    if (input.tratamiento !== undefined) { if (!['Dr.', 'Dra.', '', null].includes(input.tratamiento)) e.tratamiento = 'Elige Dr. o Dra.'; else patch.tratamiento = input.tratamiento || null; }
    if (input.estado !== undefined) { if (!['pendiente', 'validado', 'inactivo'].includes(input.estado)) e.estado = 'Estado no válido.'; else patch.estado = input.estado; }
    if (input.matricula !== undefined) {
      const mat = normalizarMatricula(input.matricula);
      if (mat === false) e.matricula = 'Escribe la matrícula con números y guion, como aparece en Close-Up (ej.: 0000000206-91).';
      else if (mat) {
        const otro = (await data.list('medicos')).find((x) => x.id !== id && x.estado !== 'inactivo' && x.matricula === mat);
        if (otro) e.matricula = `Esa matrícula ya la tiene ${otro.nombre}. Si es la misma persona, únelos en "Repetidos".`;
        else patch.matricula = mat;
      } else patch.matricula = null;
    }
    if (Object.keys(e).length) invalido(e);
    const out = await data.update('medicos', id, patch);
    await audit({ actorId: actor.id, action: 'medico_editado', entity: 'medico', entityId: id, before: Object.fromEntries(Object.keys(patch).map((k) => [k, m[k] ?? null])), after: patch });
    return out;
  }

  async function listar() {
    return (await data.list('medicos')).sort((a, b) => a.provincia.localeCompare(b.provincia, 'es') || a.municipio.localeCompare(b.municipio, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
  }

  // ---------------------------------------------------------------- documento
  const COLS = { nombre: /^(nombre|medico|doctor)/, especialidad: /^especialidad/, establecimiento: /^(establecimiento|centro|hospital|clinica|lugar)/, provincia: /^provincia/, municipio: /^(municipio|ciudad)/, telefono: /^(telefono|celular|tel)/, instagram: /^instagram/, facebook: /^facebook/, web: /^(web|pagina|sitio)/ };
  function deHoja(hoja) {
    const col = Object.fromEntries(Object.entries(COLS).map(([k, re]) => [k, hoja.columnas.find((c) => re.test(c))]));
    if (!col.nombre) return null;
    return hoja.filas.filter((f) => !/^ejemplo/i.test(String(f[col.nombre] ?? ''))).map((f) => Object.fromEntries(Object.entries(col).map(([k, c]) => [k, c ? f[c] ?? '' : '']))).filter((x) => String(x.nombre).trim());
  }
  /** Lee el documento y devuelve la vista previa (no guarda). */
  async function leerDocumento(actor, archivo) {
    permitir(puedeRegistrar(actor), 'No tienes permiso para registrar médicos.');
    if (!archivo?.base64) invalido({ archivo: 'Elige el archivo.' });
    const buf = Buffer.from(archivo.base64, 'base64');
    if (buf.length > 6 * 1024 * 1024) throw new HttpError(413, 'El archivo no puede pasar de 6 MB.', { archivo: 'Archivo demasiado grande.' });
    const establecimientos = (await data.list('establecimientos')).filter((x) => x.estado !== 'inactivo');
    const tipo = String(archivo.tipo ?? '');
    const esHoja = /\.(xlsx|csv)$/i.test(archivo.nombre ?? '') || /spreadsheet|csv/.test(tipo);
    let crudas; let fuente = 'documento'; let notas = null;
    const nombresEst = establecimientos.slice(0, 300).map((x) => `${x.nombre} (${x.municipio})`);
    if (esHoja) {
      let hoja;
      try { hoja = leerHoja(buf, archivo.nombre); } catch (err) { invalido({ archivo: err.message }); }
      crudas = deHoja(hoja);
      if (!crudas) {
        if (!lector?.activo) invalido({ archivo: 'La hoja no tiene la columna "Nombre". Usa la plantilla de Excel: la lectura con inteligencia artificial está desactivada por ahora.' });
        const texto = [hoja.columnas.join(' | '), ...hoja.filas.slice(0, 1500).map((f) => hoja.columnas.map((c) => f[c] ?? '').join(' | '))].join('\n');
        ({ filas: crudas, notas } = await lector.leerMedicos({ texto, establecimientos: nombresEst }).catch((er) => { throw new HttpError(er.status ?? 502, er.message); }));
        fuente = 'ia';
      }
    } else {
      if (!lector?.activo) throw new HttpError(503, 'La lectura de PDF y fotos con inteligencia artificial está desactivada por ahora. Usa la plantilla de Excel.', { archivo: 'Usa la plantilla de Excel.' });
      ({ filas: crudas, notas } = await lector.leerMedicos({ tipo, base64: archivo.base64, establecimientos: nombresEst }).catch((er) => { throw new HttpError(er.status ?? 502, er.message); }));
      fuente = 'ia';
    }
    if (!crudas.length) invalido({ archivo: 'No se encontraron médicos en el archivo.' });
    if (crudas.length > 1000) invalido({ archivo: 'Máximo 1,000 médicos por archivo; divídelo en partes.' });
    const todos = await data.list('medicos'); const vistosArchivo = new Map();
    const filas = crudas.map((c, i) => {
      const { nombre, especialidad: espNombre } = limpiarNombre(c.nombre);
      const especialidad = especialidadDe(c.especialidad) ?? (normalizeName(c.especialidad) || espNombre || null);
      const prov = provinciaOficial(c.provincia); const mun = prov ? municipioOficial(prov, c.municipio) : null;
      const delMun = establecimientos.filter((x) => (!mun || x.municipio === mun) && (!prov || x.provincia === prov));
      const m = c.establecimiento ? emparejar(c.establecimiento, delMun.length ? delMun : establecimientos, (x) => x.nombre) : { elegido: null, opciones: [] };
      const est = m.elegido;
      const municipio = est?.municipio ?? mun; const provincia = est?.provincia ?? prov;
      const telefono = c.telefono ? telefonoRD(c.telefono) : null;
      const avisos = [];
      if (!especialidad) avisos.push('Sin especialidad: queda "Por confirmar".');
      if (c.establecimiento && !est) avisos.push(`No encontramos "${c.establecimiento}" en Establecimientos: elígelo o regístralo.`);
      if (!provincia || !municipio) avisos.push('Falta la provincia o el municipio: elige el establecimiento.');
      if (c.telefono && !telefono) avisos.push(`Teléfono "${c.telefono}" no válido: se omite.`);
      const ya = todos.find((x) => sinTilde(x.nombre) === sinTilde(nombre) && (!municipio || sinTilde(x.municipio) === sinTilde(municipio)))
        || (telefono && todos.find((x) => x.telefono === telefono && sinTilde(x.nombre) === sinTilde(nombre)));
      // Repetido dentro del mismo archivo: solo se carga la primera vez.
      const k = `${sinTilde(nombre)}|${sinTilde(municipio ?? '')}`;
      const repetidoEn = vistosArchivo.get(k) ?? null; if (!repetidoEn) vistosArchivo.set(k, i + 1);
      return {
        fila: i + 1, nombre, especialidad, establecimientoId: est?.id ?? null, centroLeido: normalizeName(c.establecimiento) || null,
        opciones: m.opciones.map((x) => ({ id: x.id, nombre: x.nombre, municipio: x.municipio })), provincia, municipio, telefono,
        redes: redesDe({ instagram: c.instagram, facebook: c.facebook, web: c.web }), existe: ya ? ya.id : null, repetidoEn, avisos,
      };
    });
    return { fuente, notas, filas };
  }
  /** Guarda las filas revisadas en pantalla. */
  async function confirmarDocumento(actor, { filas, fuente, soloNuevos = false } = {}) {
    permitir(puedeRegistrar(actor), 'No tienes permiso para registrar médicos.');
    if (!Array.isArray(filas) || !filas.length) invalido({ filas: 'No hay médicos para guardar.' });
    if (filas.length > 1000) invalido({ filas: 'Máximo 1,000 médicos por vez.' });
    const establecimientos = await data.list('establecimientos');
    const resumen = { creado: 0, completado: 0, existente: 0, error: 0 }; const errores = [];
    for (const [i, f] of filas.entries()) {
      if (soloNuevos && f.existe) { resumen.existente++; continue; }
      try {
        const r = await registrar(actor, { nombre: f.nombre, especialidad: f.especialidad || POR_CONFIRMAR, establecimientoId: f.establecimientoId || undefined, provincia: f.provincia, municipio: f.municipio, telefono: f.telefono, ...(f.redes ?? {}) }, { fuente: fuente === 'ia' ? 'ia' : 'documento', establecimientos });
        if (soloNuevos && r.accion !== 'creado') { resumen.existente++; continue; }
        resumen[r.accion]++;
      } catch (err) { resumen.error++; errores.push({ fila: f.fila ?? i + 1, nombre: f.nombre, error: err.fields ? Object.values(err.fields).join(' ') : err.message }); }
    }
    await audit({ actorId: actor.id, action: 'importacion', entity: 'medicos', entityId: fuente ?? 'documento', after: resumen });
    return { resumen, errores };
  }

  return { registrar, unirPorCuenta, editar, listar, leerDocumento, confirmarDocumento, especialidades: () => ESPECIALIDADES, iaActiva: () => Boolean(lector?.activo),
    lugaresParaRegistro, agregarLugarPublico, validarRegistro, crearDesdeRegistro, validarDecision, alDecidirCuenta, deCuenta, asegurarLugares, actualizarMiPerfil };
}
