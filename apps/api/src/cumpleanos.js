/**
 * Cumpleaños de los usuarios (fecha que cada persona escribe en Mi cuenta).
 * - El día del cumpleaños (8:00 a. m., Santo Domingo): felicitación a la persona (campana y correo)
 *   y aviso a la administración y la gerencia.
 * - 7 días antes: aviso a la administración y la gerencia para preparar un obsequio, si está a disponibilidad.
 * - La gestión ve los próximos cumpleaños y anota si entregó el obsequio o si no hubo disponibilidad.
 * Para la gestión solo sale el día y el mes; el año (la edad) no se muestra.
 */
import { AuthError } from './auth.js';
import { STATUS } from './roles.js';

const ROLES_GESTION = ['administrador', 'gerencia'];
const DIAS_ANTES = 7;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const ROL_TXT = { administrador: 'administración', gerencia: 'gerencia', supervisor: 'supervisión', representante: 'representante', finanzas: 'finanzas', dependiente: 'dependiente', medico: 'médico' };

const bisiesto = (a) => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;

/**
 * Valida la fecha de nacimiento escrita por la persona. Devuelve "AAAA-MM-DD", null (vacía = borrar)
 * o lanza un texto de error. Acepta "AAAA-MM-DD" (campo de fecha) o "DD/MM/AAAA".
 */
export function validarFechaNacimiento(valor, hoy) {
  const t = String(valor ?? '').trim();
  if (!t) return null;
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/); let a, mes, d;
  if (m) [, a, mes, d] = m.map(Number);
  else if ((m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) { d = Number(m[1]); mes = Number(m[2]); a = Number(m[3]); }
  else throw new Error('Escribe la fecha como día, mes y año.');
  const diasMes = [31, bisiesto(a) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (mes < 1 || mes > 12 || d < 1 || d > diasMes[mes - 1]) throw new Error('Esa fecha no existe.');
  const iso = `${String(a).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (iso > hoy) throw new Error('La fecha no puede ser en el futuro.');
  const edad = Number(hoy.slice(0, 4)) - a - (hoy.slice(5) < iso.slice(5) ? 1 : 0);
  if (edad < 15) throw new Error('Revisa el año: la persona tendría menos de 15 años.');
  if (edad > 100) throw new Error('Revisa el año.');
  return iso;
}

/** Día del cumpleaños en un año dado ("AAAA-MM-DD"). El 29 de febrero se celebra el 28 en años no bisiestos. */
export function cumpleEn(fechaNac, anio) {
  const md = String(fechaNac).slice(5, 10);
  return `${anio}-${md === '02-29' && !bisiesto(anio) ? '02-28' : md}`;
}

/** Próximo cumpleaños desde hoy (incluido) y cuántos días faltan. */
export function proximoCumple(fechaNac, hoy) {
  const a = Number(hoy.slice(0, 4));
  let f = cumpleEn(fechaNac, a);
  if (f < hoy) f = cumpleEn(fechaNac, a + 1);
  const dias = Math.round((Date.parse(`${f}T12:00:00Z`) - Date.parse(`${hoy}T12:00:00Z`)) / 864e5);
  return { fecha: f, dias };
}

/** "15 de marzo" */
export const diaMesTxt = (f) => `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]}`;

export function createCumpleanos({ data, users, notificar, notificarRoles, audit = async () => {}, hoy }) {
  const activos = async () => (await users.listUsers()).filter((u) => u.status === STATUS.ACTIVO && u.fechaNacimiento);
  const quien = (u) => `${u.fullName} (${ROL_TXT[u.role] ?? u.role}${u.position ? `, ${u.position}` : ''})`;

  /** Corre una vez al día: felicita a quien cumple hoy y avisa a la gestión de hoy y de dentro de 7 días. */
  async function revisarDia() {
    const h = hoy();
    const hoyCumplen = []; const pronto = [];
    for (const u of await activos()) {
      const { fecha, dias } = proximoCumple(u.fechaNacimiento, h);
      if (dias === 0) hoyCumplen.push(u);
      else if (dias === DIAS_ANTES) pronto.push({ u, fecha });
    }
    for (const u of hoyCumplen) {
      await notificar(u.id, { tipo: 'cumpleanos', titulo: `¡Feliz cumpleaños, ${u.fullName.split(' ')[0]}!`,
        texto: 'Todo el equipo de Laboratorio FERSUAZ te desea un feliz cumpleaños. Gracias por ser parte de esta familia. Que tengas un día muy especial.', enlace: '#inicio' });
    }
    if (hoyCumplen.length) {
      await notificarRoles(ROLES_GESTION, { tipo: 'cumpleanos_gestion', titulo: hoyCumplen.length === 1 ? `Hoy cumple años ${hoyCumplen[0].fullName}` : `Hoy cumplen años ${hoyCumplen.length} personas`,
        texto: `Hoy es el cumpleaños de:\n\n${hoyCumplen.map((u) => `• ${quien(u)}`).join('\n')}\n\nEl sistema ya le envió la felicitación. Si hay obsequio disponible, anótalo en Cumpleaños.`, enlace: '#cumpleanos' });
    }
    if (pronto.length) {
      await notificarRoles(ROLES_GESTION, { tipo: 'cumpleanos_gestion', titulo: pronto.length === 1 ? `En 7 días cumple años ${pronto[0].u.fullName}` : `En 7 días cumplen años ${pronto.length} personas`,
        texto: `El ${diaMesTxt(pronto[0].fecha)} es el cumpleaños de:\n\n${pronto.map(({ u }) => `• ${quien(u)}`).join('\n')}\n\nSi está a disponibilidad, hay tiempo de preparar un obsequio.`, enlace: '#cumpleanos' });
    }
    return { felicitados: hoyCumplen.length, avisoPrevio: pronto.length };
  }

  const soloGestion = (me) => { if (!ROLES_GESTION.includes(me?.role) || me.status !== STATUS.ACTIVO) throw new AuthError(403, 'Solo la administración o la gerencia ven los cumpleaños.'); };

  /** Próximos cumpleaños (por defecto, 60 días), con lo anotado del obsequio. Sin el año de nacimiento. */
  async function listar(me, { dias = 60 } = {}) {
    soloGestion(me);
    const h = hoy(); const tope = Math.min(Math.max(Number(dias) || 60, 1), 366);
    const obs = await data.list('cumpleObsequios');
    const todos = (await users.listUsers()).filter((u) => u.status === STATUS.ACTIVO);
    const items = todos.filter((u) => u.fechaNacimiento).map((u) => {
      const p = proximoCumple(u.fechaNacimiento, h);
      const o = obs.find((x) => x.usuarioId === u.id && Number(x.anio) === Number(p.fecha.slice(0, 4))) ?? null;
      return { usuarioId: u.id, nombre: u.fullName, rol: u.role, posicion: u.position ?? null, fecha: p.fecha, diaMes: diaMesTxt(p.fecha), dias: p.dias,
        obsequio: o ? { estado: o.estado, nota: o.nota ?? null } : null };
    }).filter((x) => x.dias <= tope).sort((a, b) => a.dias - b.dias || a.nombre.localeCompare(b.nombre, 'es'));
    return { items, sinFecha: todos.filter((u) => !u.fechaNacimiento).length, dias: tope };
  }

  /** Anota el obsequio del año: entregado o no disponible (se puede corregir; queda en la auditoría). */
  async function registrarObsequio(me, usuarioId, { estado, nota } = {}) {
    soloGestion(me);
    if (!['entregado', 'no_disponible'].includes(estado)) throw new AuthError(422, 'Elige si se entregó o si no hubo disponibilidad.');
    const u = await users.findUserById(usuarioId);
    if (!u?.fechaNacimiento) throw new AuthError(404, 'Esa persona no tiene su fecha de nacimiento.');
    const p = proximoCumple(u.fechaNacimiento, hoy());
    // Si el cumpleaños de este año ya pasó hace poco (30 días), se anota en ese año.
    const h = hoy(); const esteAnio = cumpleEn(u.fechaNacimiento, Number(h.slice(0, 4)));
    const pasado = esteAnio <= h && (Date.parse(`${h}T12:00:00Z`) - Date.parse(`${esteAnio}T12:00:00Z`)) <= 30 * 864e5;
    const anio = Number((pasado ? esteAnio : p.fecha).slice(0, 4));
    const txt = String(nota ?? '').trim().slice(0, 300) || null;
    const [cur] = (await data.list('cumpleObsequios', { usuarioId })).filter((x) => Number(x.anio) === anio);
    const item = cur ? await data.update('cumpleObsequios', cur.id, { estado, nota: txt, registradoPor: me.id })
      : await data.insert('cumpleObsequios', { usuarioId, anio, estado, nota: txt, registradoPor: me.id });
    await audit({ actorId: me.id, action: 'cumple_obsequio', entity: 'user', entityId: usuarioId, before: cur ? { estado: cur.estado, nota: cur.nota ?? null } : null, after: { anio, estado, nota: txt } });
    return { item: { usuarioId, anio, estado, nota: txt } };
  }

  return { revisarDia, listar, registrarObsequio };
}
