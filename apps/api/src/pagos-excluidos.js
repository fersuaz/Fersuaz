// Beneficiarios excluidos del pago: salen del Reporte de pagos y de Por pagar, y no se les puede registrar un pago,
// hasta que alguien los devuelva. Nada se borra: los vouchers, reportes y aportes aprobados quedan como están.
// Se guardan en configuracion (clave pagos_excluidos) con motivo, quién y cuándo; cada cambio queda en la auditoría.
import { AuthError as HttpError } from './auth.js';

export const CLAVE_EXCLUIDOS = 'pagos_excluidos';
/** Pura. Clave del beneficiario de una fila de pago: tipo + id (dependiente, farmacia o médico). */
export function claveBeneficiario(f) {
  const id = f?.tipo === 'medico' ? f.medicoId : f?.tipo === 'farmacia' ? f.farmaciaId : f?.dependienteId;
  return f?.tipo && id ? `${f.tipo}:${id}` : null;
}

export function createPagosExcluidos({ data, audit, now = () => new Date() }) {
  async function leer() {
    const c = (await data.list('configuracion', { clave: CLAVE_EXCLUIDOS }))[0] ?? null;
    return { c, items: c?.valor?.items ?? [] };
  }
  async function claves() { return new Set((await leer()).items.map((x) => x.clave)); }
  async function excluido(tipo, id) { return (await claves()).has(`${tipo}:${id}`); }
  async function exigirIncluido(tipo, id) {
    if (await excluido(tipo, id)) throw new HttpError(409, 'Este beneficiario está excluido del pago. Devuélvelo al Reporte de pagos para poder pagarle.');
  }
  async function guardar(actor, items) {
    const { c } = await leer();
    const valor = { items };
    return c ? data.update('configuracion', c.id, { valor, actualizadoPor: actor.id }) : data.insert('configuracion', { clave: CLAVE_EXCLUIDOS, valor, actualizadoPor: actor.id });
  }
  /** `beneficiarios`: [{ tipo, id, nombre }]. Motivo obligatorio. */
  async function excluir(actor, { beneficiarios = [], motivo } = {}) {
    const m = String(motivo ?? '').trim().slice(0, 300);
    if (!m) throw new HttpError(422, 'Escribe el motivo.', { motivo: 'Escribe por qué se excluyen del pago.' });
    const nuevos = (Array.isArray(beneficiarios) ? beneficiarios : []).filter((b) => ['dependiente', 'farmacia', 'medico'].includes(b?.tipo) && /^[\w-]{1,64}$/.test(String(b?.id ?? '')));
    if (!nuevos.length) throw new HttpError(422, 'Elige al menos un beneficiario.', { beneficiarios: 'Elige al menos un beneficiario.' });
    const { items } = await leer(); const ya = new Set(items.map((x) => x.clave));
    const fecha = now().toISOString();
    const add = nuevos.map((b) => ({ clave: `${b.tipo}:${b.id}`, tipo: b.tipo, id: String(b.id), nombre: String(b.nombre ?? '').slice(0, 160), motivo: m, por: actor.id, porNombre: actor.fullName ?? null, fecha }))
      .filter((x) => !ya.has(x.clave) && (ya.add(x.clave), true));
    await guardar(actor, [...items, ...add]);
    for (const x of add) await audit({ actorId: actor.id, action: 'beneficiario_excluido_del_pago', entity: x.tipo, entityId: x.id, after: { nombre: x.nombre, motivo: m } });
    return { excluidos: add.length };
  }
  async function devolver(actor, clave) {
    const { items } = await leer();
    const x = items.find((y) => y.clave === String(clave));
    if (!x) throw new HttpError(404, 'Ese beneficiario no está excluido.');
    await guardar(actor, items.filter((y) => y.clave !== x.clave));
    await audit({ actorId: actor.id, action: 'beneficiario_devuelto_al_pago', entity: x.tipo, entityId: x.id, before: { nombre: x.nombre, motivo: x.motivo } });
    return { ok: true };
  }
  return { leer, claves, excluido, exigirIncluido, excluir, devolver };
}
