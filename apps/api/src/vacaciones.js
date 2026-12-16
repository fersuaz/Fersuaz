// Vacaciones del equipo. Representantes, médicos y dependientes (y encargados de farmacia) activan o desactivan sus
// vacaciones en su panel; la gerencia, la administración y los supervisores ven cuántos están activos y cuántos de
// vacaciones, por grupo, con buscador y filtros.
// `desde` = día en que sale; `hasta` = día en que regresa (ese día ya cuenta como activo). Nada se borra.
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { hoyRD } from './periodos.js';

export const PUEDEN_VACACIONES = ['representante', 'medico', 'dependiente', 'supervisor', 'gerencia', 'finanzas'];
const VEN_EQUIPO = ['administrador', 'gerencia', 'supervisor'];
export const GRUPOS = [['medicos', 'Médicos'], ['representantes', 'Representantes'], ['dependientes', 'Dependientes'], ['encargados', 'Encargados de farmacia'], ['supervisores', 'Supervisores'], ['gerencia', 'Gerencia'], ['finanzas', 'Finanzas']];
const GRUPO_ROL = { medico: 'medicos', representante: 'representantes', supervisor: 'supervisores', gerencia: 'gerencia', finanzas: 'finanzas' };
const MAX_DIAS = 90;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dias = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const fechaCorta = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return `${d} ${MESES[m - 1]} ${y}`; };

/** Estado de una persona en un día, según sus vacaciones activas: 'vacaciones', 'programada' o 'activo'. */
export function estadoEn(vs, hoy) {
  const v = vs.filter((x) => x.estado === 'activa' && x.hasta > hoy).sort((a, b) => a.desde.localeCompare(b.desde))[0] ?? null;
  if (!v) return { estado: 'activo', vacacion: null };
  return { estado: v.desde <= hoy ? 'vacaciones' : 'programada', vacacion: v };
}

export function createVacaciones({ data, users, audit = async () => {}, notificar = null, notificarRoles = null, now = () => new Date() }) {
  const hoy = () => hoyRD(now());
  const activo = (u) => u?.status === STATUS.ACTIVO;

  /** Las que ya llegaron a su día de regreso pasan a terminadas (vuelven a activo solas). */
  async function cerrarVencidas(lista) {
    const h = hoy();
    for (const v of lista) {
      if (v.estado === 'activa' && v.hasta <= h) {
        Object.assign(v, await data.update('vacaciones', v.id, { estado: 'terminada', terminadaAt: new Date(now()).toISOString(), motivoFin: 'regreso' }));
      }
    }
    return lista;
  }
  const avisar = async (u, titulo, texto) => {
    if (!notificarRoles) return;
    const roles = u.role === 'representante' ? ['administrador', 'gerencia', 'supervisor'] : ['administrador', 'gerencia'];
    try { await notificarRoles(roles, { tipo: 'vacaciones', titulo, texto, enlace: `#vacacionesEquipo?q=${encodeURIComponent(u.fullName)}` }, { conCorreo: false }); } catch (e) { console.error('Aviso de vacaciones:', e.message); }
  };

  /** Médico de vacaciones: se avisa a los representantes de su zona que no carguen recetas a su nombre esos días. */
  async function avisarZona(u, desde, hasta) {
    if (!notificar) return;
    try {
      const ficha = (await data.list('medicos')).find((m) => m.usuarioId === u.id && !m.fusionadoCon);
      const prov = ficha?.provincia; const mun = ficha?.municipio;
      if (!prov || prov === 'Por confirmar') return;
      const zonas = await data.list('zonas');
      const reps = (await users.listUsers()).filter((r) => r.role === 'representante' && activo(r) && (() => {
        const z = zonas.find((x) => x.representanteId === r.id);
        return z ? (z.provincias ?? []).includes(prov) || (z.municipios ?? []).some((m) => m === mun || m?.municipio === mun) : r.province === prov;
      })());
      for (const r of reps) await notificar(r.id, { tipo: 'vacaciones', titulo: `${ficha.nombre} está de vacaciones`, texto: `Del ${fechaCorta(desde)} al ${fechaCorta(hasta)} no se pueden cargar recetas a su nombre con fecha de esos días. Si es un error, abre un ticket con el botón Ayuda y la administración lo revisa.`, enlace: '#inicio?ayuda=1' }, { conCorreo: false });
    } catch (e) { console.error('Aviso de vacaciones a la zona:', e.message); }
  }

  async function mia(actor) {
    if (!activo(actor)) throw new HttpError(403, 'Inicia sesión.');
    if (!PUEDEN_VACACIONES.includes(actor.role)) return { puede: false, estado: 'activo', actual: null, historial: [] };
    const vs = await cerrarVencidas(await data.list('vacaciones', { usuarioId: actor.id }));
    const { estado, vacacion } = estadoEn(vs, hoy());
    const historial = vs.filter((v) => v.estado === 'terminada').sort((a, b) => b.desde.localeCompare(a.desde)).slice(0, 5)
      .map((v) => ({ desde: v.desde, hasta: v.hasta, motivoFin: v.motivoFin ?? null }));
    return { puede: true, hoy: hoy(), estado, actual: vacacion ? { id: vacacion.id, desde: vacacion.desde, hasta: vacacion.hasta, nota: vacacion.nota ?? null } : null, historial };
  }

  async function activar(actor, { desde, hasta, nota } = {}) {
    if (!activo(actor) || !PUEDEN_VACACIONES.includes(actor.role)) throw new HttpError(403, 'Esta opción no está disponible para tu cuenta.');
    const h = hoy(); const e = {};
    if (!ISO.test(String(desde ?? '')) || Number.isNaN(Date.parse(desde))) e.desde = 'Elige el día en que sales.';
    else if (desde < h) e.desde = 'El día en que sales no puede ser antes de hoy.';
    if (!ISO.test(String(hasta ?? '')) || Number.isNaN(Date.parse(hasta))) e.hasta = 'Elige el día en que regresas.';
    else if (!e.desde && hasta <= desde) e.hasta = 'El regreso tiene que ser después del día en que sales.';
    else if (!e.desde && dias(desde, hasta) > MAX_DIAS) e.hasta = `Son más de ${MAX_DIAS} días. Habla con la gerencia.`;
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa las fechas.', e);
    const vs = await cerrarVencidas(await data.list('vacaciones', { usuarioId: actor.id }));
    const ya = estadoEn(vs, h).vacacion;
    if (ya) throw new HttpError(409, `Ya tienes vacaciones del ${fechaCorta(ya.desde)} al ${fechaCorta(ya.hasta)}. Desactívalas primero para cambiarlas.`);
    const texto = String(nota ?? '').trim().slice(0, 300) || null;
    const v = await data.insert('vacaciones', { usuarioId: actor.id, desde, hasta, nota: texto, estado: 'activa', creadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'vacaciones_activadas', entity: 'vacaciones', entityId: v.id, after: { desde, hasta, nota: texto } });
    await avisar(actor, `${actor.fullName} estará de vacaciones`, `Del ${fechaCorta(desde)}; regresa el ${fechaCorta(hasta)}.${texto ? ` Nota: ${texto}` : ''}`);
    if (actor.role === 'medico') await avisarZona(actor, desde, hasta);
    return mia(actor);
  }

  async function desactivar(actor) {
    if (!activo(actor) || !PUEDEN_VACACIONES.includes(actor.role)) throw new HttpError(403, 'Esta opción no está disponible para tu cuenta.');
    const vs = await cerrarVencidas(await data.list('vacaciones', { usuarioId: actor.id }));
    const { vacacion: v, estado } = estadoEn(vs, hoy());
    if (!v) throw new HttpError(409, 'No tienes vacaciones activas.');
    await data.update('vacaciones', v.id, { estado: 'terminada', terminadaAt: new Date(now()).toISOString(), terminadaPor: actor.id, motivoFin: 'manual' });
    await audit({ actorId: actor.id, action: 'vacaciones_desactivadas', entity: 'vacaciones', entityId: v.id, before: { desde: v.desde, hasta: v.hasta } });
    await avisar(actor, estado === 'programada' ? `${actor.fullName} canceló sus vacaciones` : `${actor.fullName} volvió de vacaciones`, estado === 'programada' ? `Eran del ${fechaCorta(v.desde)} al ${fechaCorta(v.hasta)}.` : 'Ya está activo otra vez.');
    return mia(actor);
  }

  /** Todo el equipo con su estado de hoy, por grupo. Para la gerencia, la administración y los supervisores. */
  async function equipo(actor) {
    if (!activo(actor) || !VEN_EQUIPO.includes(actor.role)) throw new HttpError(403, 'Esta sección es de la gerencia y la administración.');
    const h = hoy();
    const [us, vsTodas, medicos, farmacias, reps, zonas] = await Promise.all([users.listUsers(), data.list('vacaciones'), data.list('medicos'), data.list('farmacias'), data.list('reportesFarmacia'), data.list('zonas')]);
    await cerrarVencidas(vsTodas);
    const porU = new Map(); for (const v of vsTodas) { const xs = porU.get(v.usuarioId) ?? []; xs.push(v); porU.set(v.usuarioId, xs); }
    const encargados = new Set(reps.map((r) => r.cargadoPor).filter(Boolean));
    const fichaDe = new Map(medicos.filter((m) => m.usuarioId && !m.fusionadoCon).map((m) => [m.usuarioId, m]));
    const F = new Map(farmacias.map((f) => [f.id, f])); const Z = new Map(zonas.map((z) => [z.representanteId, z]));
    const real = (x) => (x && x !== 'Por confirmar' ? x : null);
    const personas = [];
    for (const u of us) {
      if (!activo(u) || !PUEDEN_VACACIONES.includes(u.role)) continue;
      const grupo = GRUPO_ROL[u.role] ?? (u.position === 'Encargado' || encargados.has(u.id) ? 'encargados' : 'dependientes');
      let provincia = null; let municipio = null; let farmacia = null;
      if (u.role === 'medico') { const m = fichaDe.get(u.id); provincia = real(m?.provincia); municipio = real(m?.municipio); }
      else if (u.role === 'dependiente') { const f = F.get(u.farmaciaId); provincia = f?.provincia ?? u.province ?? null; municipio = f?.municipio ?? null; farmacia = f?.nombre ?? u.pharmacy ?? null; }
      else if (u.role === 'representante') { const z = Z.get(u.id); provincia = (z?.provincias ?? [])[0] ?? u.province ?? null; }
      else provincia = u.province ?? null;
      const { estado, vacacion: v } = estadoEn(porU.get(u.id) ?? [], h);
      personas.push({ id: u.id, nombre: u.fullName, grupo, puesto: u.position ?? null, correo: u.email ?? null, provincia, municipio, farmacia,
        estado, vacacionId: v?.id ?? null, recetasPermitidas: v ? Boolean(v.recetasPermitidas) : null, desde: v?.desde ?? null, hasta: v?.hasta ?? null, nota: v?.nota ?? null, diasParaRegresar: v && estado === 'vacaciones' ? dias(h, v.hasta) : null });
    }
    personas.sort((a, b) => ({ vacaciones: 0, programada: 1, activo: 2 }[a.estado] - { vacaciones: 0, programada: 1, activo: 2 }[b.estado]) || String(a.hasta ?? '').localeCompare(String(b.hasta ?? '')) || a.nombre.localeCompare(b.nombre, 'es'));
    const grupos = GRUPOS.map(([id, nombre]) => {
      const xs = personas.filter((p) => p.grupo === id);
      const vac = xs.filter((p) => p.estado === 'vacaciones').length;
      return { id, nombre, total: xs.length, vacaciones: vac, activos: xs.length - vac, programadas: xs.filter((p) => p.estado === 'programada').length };
    });
    const provincias = [...new Set(personas.map((p) => p.provincia).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    return { hoy: h, grupos, personas, provincias };
  }

  /** El administrador desbloquea (o vuelve a bloquear) las recetas de un médico de vacaciones, si fue un error. */
  async function permitirRecetas(actor, id, { permitir } = {}) {
    if (!activo(actor) || actor.role !== 'administrador') throw new HttpError(403, 'Solo la administración desbloquea las recetas de un médico de vacaciones.');
    if (typeof permitir !== 'boolean') throw new HttpError(422, 'Indica si se permiten las recetas.');
    const v = await data.get('vacaciones', String(id));
    if (!v || v.estado !== 'activa') throw new HttpError(404, 'Esas vacaciones no están activas.');
    const u = await users.findUserById(v.usuarioId);
    if (u?.role !== 'medico') throw new HttpError(409, 'Solo aplica a médicos.');
    const out = await data.update('vacaciones', v.id, { recetasPermitidas: permitir, permitidasPor: actor.id });
    await audit({ actorId: actor.id, action: permitir ? 'vacaciones_recetas_permitidas' : 'vacaciones_recetas_bloqueadas', entity: 'vacaciones', entityId: v.id, after: { medico: u.fullName, desde: v.desde, hasta: v.hasta } });
    return { id: out.id, recetasPermitidas: Boolean(out.recetasPermitidas) };
  }

  return { mia, activar, desactivar, equipo, permitirRecetas };
}

/**
 * ¿Está de vacaciones este médico (ficha) en esa fecha, sin desbloqueo? Devuelve sus vacaciones o null.
 * Se usa al cargar una receta a su nombre: en esos días no se recibe, salvo que la administración lo desbloquee.
 */
export async function vacacionesDelMedico(data, medico, fecha) {
  if (!medico?.usuarioId || !ISO.test(String(fecha ?? ''))) return null;
  const vs = await data.list('vacaciones', { usuarioId: medico.usuarioId });
  return vs.find((v) => v.estado === 'activa' && !v.recetasPermitidas && v.desde <= fecha && fecha < v.hasta) ?? null;
}

/**
 * Aporte mensual: si las vacaciones de un médico duran más de 30 días, no se paga ningún mes que toquen.
 * Solo lo ve la administración (al médico no se le informa la regla). Cuenta lo que duraron de verdad: si las
 * desactivó antes, hasta ese día; si las canceló antes de salir, no cuentan. Devuelve Map(mes AAAA-MM → detalle).
 */
export const DIAS_SIN_APORTE = 30;
export function mesesSinAporteMensual(vs) {
  const out = new Map();
  for (const v of vs) {
    if (!ISO.test(String(v.desde)) || !ISO.test(String(v.hasta))) continue;
    let fin = v.hasta;
    if (v.estado === 'terminada' && v.motivoFin === 'manual' && v.terminadaAt) { const d = hoyRD(new Date(v.terminadaAt)); if (d < fin) fin = d; }
    const n = dias(v.desde, fin);
    if (n <= DIAS_SIN_APORTE) continue;
    const ultimo = new Date(Date.parse(`${fin}T12:00:00Z`) - 86400000).toISOString().slice(0, 10); // último día de vacaciones
    for (let m = v.desde.slice(0, 7); m <= ultimo.slice(0, 7);) {
      if (!out.has(m)) out.set(m, { desde: v.desde, hasta: fin, dias: n });
      const [y, mm] = m.split('-').map(Number); m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`;
    }
  }
  return out;
}
