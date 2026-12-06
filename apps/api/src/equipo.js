// Equipo del supervisor: qué representantes tiene a su cargo y cómo van.
// - Administración y gerencia asignan; el supervisor solo consulta.
// - Un supervisor con equipo ve y revisa solo lo de su equipo (recetas, vouchers, viáticos). Sin equipo, ve todo.
import { AuthError as HttpError } from './auth.js';

const ASIGNAN = ['administrador', 'gerencia'];
const activo = (u) => u?.status === 'activo';
const r2 = (n) => Math.round(Number(n) * 100) / 100;

/** Ids de los representantes del supervisor (Set) o null si no es supervisor o no tiene equipo asignado. */
export async function equipoDe(users, actor) {
  if (actor?.role !== 'supervisor') return null;
  const ids = (await users.listUsers()).filter((u) => u.supervisorId === actor.id && u.role === 'representante').map((u) => u.id);
  return ids.length ? new Set(ids) : null;
}

export function createEquipo({ data, users, audit = async () => {}, hoy }) {
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };

  /** Supervisores con sus representantes, y los representantes sin supervisor (para asignar). */
  async function organigrama(actor) {
    permitir(activo(actor) && [...ASIGNAN, 'supervisor'].includes(actor.role));
    const us = (await users.listUsers()).filter((u) => u.status === 'activo');
    const reps = us.filter((u) => u.role === 'representante');
    const sups = us.filter((u) => u.role === 'supervisor');
    const ficha = (u) => ({ id: u.id, nombre: u.fullName, posicion: u.position ?? null, supervisorId: u.supervisorId ?? null });
    return {
      supervisores: sups.map((s) => ({ id: s.id, nombre: s.fullName, equipo: reps.filter((r) => r.supervisorId === s.id).map(ficha) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      sinSupervisor: reps.filter((r) => !r.supervisorId || !sups.some((s) => s.id === r.supervisorId)).map(ficha).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      puedeAsignar: ASIGNAN.includes(actor.role),
    };
  }

  /** Asigna (o quita, con supervisorId vacío) el supervisor de un representante. */
  async function asignar(actor, representanteId, supervisorId) {
    permitir(activo(actor) && ASIGNAN.includes(actor.role), 'Solo la administración o la gerencia asignan el equipo de un supervisor.');
    const rep = await users.findUserById(String(representanteId ?? ''));
    if (!rep || rep.role !== 'representante') throw new HttpError(404, 'Ese representante no existe.');
    let sup = null;
    if (supervisorId) {
      sup = await users.findUserById(String(supervisorId));
      if (!sup || sup.role !== 'supervisor' || sup.status !== 'activo') throw new HttpError(422, 'Elige un supervisor activo.', { supervisorId: 'Elige un supervisor activo.' });
    }
    const antes = rep.supervisorId ?? null;
    const out = await users.updateUser(rep.id, { supervisorId: sup?.id ?? null });
    await audit({ actorId: actor.id, action: 'equipo_supervisor_asignado', entity: 'user', entityId: rep.id, before: { supervisorId: antes }, after: { supervisorId: sup?.id ?? null, supervisor: sup?.fullName ?? null } });
    return { id: out.id, supervisorId: out.supervisorId ?? null };
  }

  /** Mi equipo (supervisor): cómo va cada representante en el mes y qué tiene pendiente de revisar. */
  async function miEquipo(actor, { mes } = {}) {
    permitir(activo(actor) && actor.role === 'supervisor', 'Solo para supervisores.');
    const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes ?? '')) ? mes : hoy().slice(0, 7);
    const reps = (await users.listUsers()).filter((u) => u.role === 'representante' && u.supervisorId === actor.id && u.status === 'activo');
    const [recetas, vouchers, presupuestos] = await Promise.all([data.list('recetas'), data.list('vouchers'), data.list('presupuestos')]);
    const dia = hoy();
    const items = reps.map((u) => {
      const rs = recetas.filter((r) => (r.cargadoPor ?? r.promotoraId) === u.id);
      const vs = vouchers.filter((v) => v.registradoPor === u.id);
      const delMes = rs.filter((r) => String(r.fecha).startsWith(m));
      const vMes = vs.filter((v) => String(v.fecha).startsWith(m));
      const ultima = [...rs.map((r) => r.fecha), ...vs.map((v) => v.fecha)].filter(Boolean).sort().at(-1) ?? null;
      const p = presupuestos.find((x) => x.representanteId === u.id && x.mes === m);
      return {
        id: u.id, nombre: u.fullName, posicion: u.position ?? null,
        recetas: { mes: delMes.length, aprobadas: delMes.filter((r) => (r.estado ?? 'aprobada') === 'aprobada').length, pendientes: rs.filter((r) => r.estado === 'pendiente').length, hoy: rs.filter((r) => r.fecha === dia).length },
        vouchers: { mes: vMes.length, pendientes: vs.filter((v) => v.estado === 'pendiente').length, ventas: r2(vMes.filter((v) => v.estado === 'aprobado').reduce((s, v) => s + (Number(v.total) || 0), 0)) },
        ultimaActividad: ultima, diasSinActividad: ultima ? Math.max(0, Math.round((Date.parse(`${dia}T12:00:00Z`) - Date.parse(`${String(ultima).slice(0, 10)}T12:00:00Z`)) / 864e5)) : null,
        presupuesto: p ? { estado: p.estado, id: p.id } : null,
      };
    }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return {
      mes: m, items,
      totales: { representantes: items.length, recetasMes: items.reduce((s, x) => s + x.recetas.mes, 0), recetasPendientes: items.reduce((s, x) => s + x.recetas.pendientes, 0), vouchersPendientes: items.reduce((s, x) => s + x.vouchers.pendientes, 0), ventas: r2(items.reduce((s, x) => s + x.vouchers.ventas, 0)), sinActividad: items.filter((x) => x.diasSinActividad == null || x.diasSinActividad >= 3).length },
    };
  }

  return { organigrama, asignar, miEquipo };
}
