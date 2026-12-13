// Cuentas de prueba: la administración busca todas las cuentas de un correo (Gmail ignora puntos y "+algo") y las
// elimina. No se borra nada que ya se haya pagado: si una cuenta tiene un pago registrado, se deja y se avisa.
// "Eliminar" = la cuenta queda inactiva, sin poder entrar y con el correo liberado; lo que cargó sin pagar se anula
// (sale de revisión, metas, comisiones y pagos) y su cuenta de banco se quita. Todo queda en la auditoría.
import { AuthError as HttpError } from './auth.js';

/** Correo normalizado: minúsculas; en Gmail sin puntos ni "+etiqueta" (todas esas variantes llegan al mismo buzón). */
export function correoBase(correo) {
  const e = String(correo ?? '').trim().toLowerCase();
  const [local, dominio] = e.split('@');
  if (!local || !dominio) return e;
  if (['gmail.com', 'googlemail.com'].includes(dominio)) return `${local.split('+')[0].replace(/\./g, '')}@gmail.com`;
  return `${local.split('+')[0]}@${dominio}`;
}

const MOTIVO = 'Cuenta de prueba eliminada';

export function createCuentasPrueba({ data, store, audit = async () => {} }) {
  const permitir = (u) => { if (!(u?.status === 'activo' && u.role === 'administrador')) throw new HttpError(403, 'Solo la administración elimina cuentas de prueba.'); };

  async function buscar(actor, correo) {
    permitir(actor);
    const base = correoBase(correo);
    if (!base.includes('@')) throw new HttpError(422, 'Escribe el correo de las cuentas de prueba.', { correo: 'Escribe un correo.' });
    const [us, vouchers, recetas, reportes, cierres, cuentas] = await Promise.all([store.listUsers(), data.list('vouchers'), data.list('recetas'),
      data.list('reportesFarmacia'), data.list('cierres'), data.list('cuentasBanco')]);
    const items = us.filter((u) => u.email && correoBase(u.email) === base && u.id !== actor.id).map((u) => {
      const vs = vouchers.filter((v) => v.dependienteId === u.id || v.registradoPor === u.id);
      const rs = recetas.filter((r) => r.cargadoPor === u.id || r.promotoraId === u.id);
      const rf = reportes.filter((r) => r.cargadoPor === u.id);
      const cs = cierres.filter((c) => c.dependienteId === u.id);
      const pagados = cs.filter((c) => c.pagadoAt).length + rf.filter((r) => r.pagadoAt).length;
      return { id: u.id, nombre: u.fullName, correo: u.email, rol: u.role, estado: u.status, vouchers: vs.length, recetas: rs.length, reportes: rf.length,
        cuentaBanco: cuentas.some((c) => c.usuarioId === u.id), pagados, sePuede: pagados === 0 };
    });
    return { correo: base, items };
  }

  async function eliminar(actor, { correo, ids = [] } = {}) {
    const { items } = await buscar(actor, correo);
    const elegidas = items.filter((x) => (ids.length ? ids.includes(x.id) : true));
    if (!elegidas.length) throw new HttpError(404, 'No hay cuentas con ese correo.');
    const [vouchers, recetas, reportes, cierres, cuentas] = await Promise.all([data.list('vouchers'), data.list('recetas'), data.list('reportesFarmacia'), data.list('cierres'), data.list('cuentasBanco')]);
    const hechas = []; const saltadas = [];
    for (const x of elegidas) {
      if (!x.sePuede) { saltadas.push({ nombre: x.nombre, motivo: 'Tiene pagos registrados: un pago no se borra.' }); continue; }
      const anulado = { vouchers: 0, recetas: 0, reportes: 0, cierres: 0, cuentas: 0 };
      for (const v of vouchers.filter((v) => (v.dependienteId === x.id || v.registradoPor === x.id) && v.estado !== 'rechazado')) { await data.update('vouchers', v.id, { estado: 'rechazado', motivo: MOTIVO, corregible: false }); anulado.vouchers++; }
      for (const r of recetas.filter((r) => (r.cargadoPor === x.id || r.promotoraId === x.id) && !['rechazada', 'anulada'].includes(r.estado))) { await data.update('recetas', r.id, { estado: 'rechazada', motivo: MOTIVO, corregible: false }); anulado.recetas++; }
      for (const r of reportes.filter((r) => r.cargadoPor === x.id && r.estado !== 'rechazado' && !r.pagadoAt)) { await data.update('reportesFarmacia', r.id, { estado: 'rechazado', motivo: MOTIVO }); anulado.reportes++; }
      for (const c of cierres.filter((c) => c.dependienteId === x.id && !c.pagadoAt)) { await data.remove('cierres', c.id); anulado.cierres++; }
      for (const c of cuentas.filter((c) => c.usuarioId === x.id)) { await data.remove('cuentasBanco', c.id); anulado.cuentas++; }
      await store.updateUser(x.id, { status: 'inactivo', email: `eliminada.${x.id.slice(0, 8)}@prueba.invalid`, fullName: /\(eliminada\)$/.test(x.nombre) ? x.nombre : `${x.nombre} (eliminada)` });
      await audit({ actorId: actor.id, action: 'cuenta_prueba_eliminada', entity: 'usuario', entityId: x.id, before: { nombre: x.nombre, correo: x.correo, rol: x.rol, estado: x.estado }, after: { estado: 'inactivo', anulado } });
      hechas.push({ nombre: x.nombre, ...anulado });
    }
    return { eliminadas: hechas.length, hechas, saltadas };
  }

  return { buscar, eliminar };
}
