// Cuenta de banco de la dependiente (para el pago de su comisión).
// Solo BHD, Banco Popular y Banreservas; cuenta de ahorro o corriente. El correo se completa con el de su cuenta.
// El número completo lo ven ella, la administración, la gerencia y finanzas; los demás lo ven enmascarado.
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { normalizeName } from './validation.js';
import { errorCorreo } from './correo-forma.js';

export const BANCOS = Object.freeze({ bhd: 'BHD', popular: 'Banco Popular', banreservas: 'Banreservas' });
export const TIPOS_CUENTA = Object.freeze({ ahorro: 'Ahorro', corriente: 'Corriente' });
/** Bancos para la cuenta de un médico (pago de aportes). */
export const BANCOS_MEDICO = Object.freeze({ ...BANCOS, scotiabank: 'Scotiabank', santacruz: 'Banco Santa Cruz', promerica: 'Banco Promerica', bdi: 'Banco BDI', caribe: 'Banco Caribe',
  banesco: 'Banesco', vimenca: 'Banco Vimenca', lopezdeharo: 'Banco López de Haro', lafise: 'Banco Lafise', ademi: 'Banco Ademi', apap: 'APAP', cibao: 'Asociación Cibao', lanacional: 'Asociación La Nacional', citibank: 'Citibank' });
const VEN_COMPLETO = ['administrador', 'gerencia', 'finanzas'];

/** ····1234: solo los últimos 4 dígitos. */
export const enmascarar = (numero) => `····${String(numero ?? '').slice(-4)}`;

export function createBanco({ data, users, audit }) {
  const activo = (a) => a?.status === STATUS.ACTIVO;
  // Cédula: 001-1234567-8 cuando son 11 dígitos; enmascarada igual que el número para quien no la ve completa.
  const cedulaVisible = (x) => (/^\d{11}$/.test(x) ? `${x.slice(0, 3)}-${x.slice(3, 10)}-${x.slice(10)}` : /^\d{9}$/.test(x) ? `${x.slice(0, 1)}-${x.slice(1, 3)}-${x.slice(3, 8)}-${x.slice(8)}` : x);
  const vista = (c, completo) => c && ({ ...c, bancoNombre: BANCOS_MEDICO[c.banco], tipoNombre: TIPOS_CUENTA[c.tipo], numero: completo ? c.numero : enmascarar(c.numero),
    identificacion: c.identificacion ? (completo ? cedulaVisible(c.identificacion) : enmascarar(c.identificacion)) : null,
    estadoDatos: c.medicoId ? (c.identificacion && c.correo ? 'completos' : 'incompletos') : c.farmaciaId ? (c.identificacion ? 'completos' : 'incompletos') : 'completos', completo });
  const deUsuario = async (id) => (await data.list('cuentasBanco', { usuarioId: id }))[0] ?? null;

  async function ver(actor, usuarioId) {
    const id = usuarioId ?? actor?.id;
    const propia = activo(actor) && actor.id === id;
    const gestion = activo(actor) && [...VEN_COMPLETO, 'supervisor'].includes(actor.role);
    if (!propia && !gestion) throw new HttpError(403, 'No tienes permiso para ver esta cuenta.');
    const u = await users.findUserById(id);
    if (!u || u.role !== 'dependiente') throw new HttpError(404, 'La dependiente no existe.');
    return { cuenta: vista(await deUsuario(id), propia || VEN_COMPLETO.includes(actor.role)), correoSugerido: u.email ?? null, titularSugerido: u.fullName };
  }

  /** La dependiente guarda o actualiza su cuenta (la gestión también puede corregirla). */
  async function guardar(actor, usuarioId, input = {}) {
    const id = usuarioId ?? actor?.id;
    const propia = activo(actor) && actor.role === 'dependiente' && actor.id === id;
    if (!propia && !(activo(actor) && ['administrador', 'gerencia', 'finanzas'].includes(actor.role))) throw new HttpError(403, 'Solo la dependiente, finanzas o la gerencia registran la cuenta de banco.');
    const u = await users.findUserById(id);
    if (!u || u.role !== 'dependiente') throw new HttpError(404, 'La dependiente no existe.');
    const e = {};
    if (!BANCOS[input.banco]) e.banco = 'Elige el banco: BHD, Banco Popular o Banreservas.';
    if (!TIPOS_CUENTA[input.tipo]) e.tipo = 'Elige si la cuenta es de ahorro o corriente.';
    const numero = String(input.numero ?? '').replace(/[\s-]/g, '');
    if (!/^\d{6,20}$/.test(numero)) e.numero = 'Escribe el número de cuenta, solo dígitos (entre 6 y 20).';
    const titular = normalizeName(input.titular) || u.fullName;
    if (titular.length < 3) e.titular = 'Escribe el nombre del titular de la cuenta.';
    const correo = String(input.correo ?? '').trim().toLowerCase() || (u.email ?? '');
    if (!correo) e.correo = 'Escribe un correo válido para el aviso de la transferencia.'; else if (errorCorreo(correo)) e.correo = errorCorreo(correo);
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    const antes = await deUsuario(id);
    const datos = { usuarioId: id, banco: input.banco, tipo: input.tipo, numero, titular: titular.slice(0, 120), correo, actualizadoPor: actor.id };
    const c = antes ? await data.update('cuentasBanco', antes.id, datos) : await data.insert('cuentasBanco', datos);
    // Auditoría sin el número completo
    await audit({ actorId: actor.id, action: antes ? 'cuenta_banco_actualizada' : 'cuenta_banco_registrada', entity: 'cuenta_banco', entityId: c.id,
      before: antes ? { banco: antes.banco, tipo: antes.tipo, numero: enmascarar(antes.numero) } : null, after: { banco: c.banco, tipo: c.tipo, numero: enmascarar(c.numero) } });
    return vista(c, true);
  }

  /** Para pagos: cuentas de todas las dependientes (completas para finanzas, gerencia y administración). */
  async function listar(actor) {
    if (!(activo(actor) && [...VEN_COMPLETO, 'supervisor'].includes(actor.role))) throw new HttpError(403, 'No tienes permiso para esta acción.');
    const completo = VEN_COMPLETO.includes(actor.role);
    return (await data.list('cuentasBanco')).filter((c) => c.usuarioId).map((c) => vista(c, completo));
  }
  // ------------------------------------------------------------ cuenta del médico (pago de aportes)
  const deMedico = async (id) => (await data.list('cuentasBanco', { medicoId: id }))[0] ?? null;
  /** El número completo lo ven el médico, la administración, la gerencia y finanzas; la supervisión, enmascarado. */
  async function verMedico(actor, medicoId) {
    const m = await data.get('medicos', String(medicoId));
    if (!m) throw new HttpError(404, 'El médico no existe.');
    const propio = activo(actor) && actor.role === 'medico' && m.usuarioId === actor.id;
    if (!propio && !(activo(actor) && [...VEN_COMPLETO, 'supervisor'].includes(actor.role))) throw new HttpError(403, 'No tienes permiso para ver esta cuenta.');
    const u = m.usuarioId ? await users.findUserById(m.usuarioId) : null;
    return { cuenta: vista(await deMedico(m.id), propio || VEN_COMPLETO.includes(actor.role)), correoSugerido: u?.email ?? null, titularSugerido: m.nombre };
  }
  async function guardarMedico(actor, medicoId, input = {}) {
    const m = await data.get('medicos', String(medicoId));
    if (!m) throw new HttpError(404, 'El médico no existe.');
    const propio = activo(actor) && actor.role === 'medico' && m.usuarioId === actor.id;
    if (!propio && !(activo(actor) && VEN_COMPLETO.includes(actor.role))) throw new HttpError(403, 'Solo el médico, finanzas, la gerencia o la administración registran su cuenta de banco.');
    const e = {};
    if (!BANCOS_MEDICO[input.banco]) e.banco = 'Elige el banco.';
    if (!TIPOS_CUENTA[input.tipo]) e.tipo = 'Elige si la cuenta es de ahorro o corriente.';
    const numero = String(input.numero ?? '').replace(/[\s-]/g, '');
    if (!/^\d{6,20}$/.test(numero)) e.numero = 'Escribe el número de cuenta, solo dígitos (entre 6 y 20).';
    const titular = normalizeName(input.titular) || m.nombre;
    if (titular.length < 3) e.titular = 'Escribe el nombre del titular de la cuenta.';
    const correo = String(input.correo ?? '').trim().toLowerCase();
    if (correo && errorCorreo(correo)) e.correo = errorCorreo(correo);
    const identificacion = String(input.identificacion ?? '').toUpperCase().replace(/[\s-]/g, '');
    if (identificacion && !/^[A-Z0-9]{5,20}$/.test(identificacion)) e.identificacion = 'Escribe la cédula (11 dígitos) o el pasaporte, sin otros signos.';
    else if (/^\d+$/.test(identificacion) && identificacion.length !== 11) e.identificacion = 'La cédula tiene 11 dígitos.';
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    const antes = await deMedico(m.id);
    const datos = { medicoId: m.id, banco: input.banco, tipo: input.tipo, numero, titular: titular.slice(0, 120), correo: correo || '', identificacion: identificacion || null, actualizadoPor: actor.id };
    const c = antes ? await data.update('cuentasBanco', antes.id, datos) : await data.insert('cuentasBanco', datos);
    await audit({ actorId: actor.id, action: antes ? 'cuenta_banco_medico_actualizada' : 'cuenta_banco_medico_registrada', entity: 'cuenta_banco', entityId: c.id,
      before: antes ? { banco: antes.banco, tipo: antes.tipo, numero: enmascarar(antes.numero) } : null, after: { medicoId: m.id, banco: c.banco, tipo: c.tipo, numero: enmascarar(c.numero) } });
    return vista(c, true);
  }
  /** Para el aviso de pago a un médico sin cuenta en el portal: el correo de su cuenta de banco. */
  async function correoMedico(medicoId) { return (await deMedico(medicoId))?.correo || null; }
  // ------------------------------------------------------------ cuenta de la farmacia (pago de sus reportes)
  const deFarmacia = async (id) => (await data.list('cuentasBanco', { farmaciaId: id }))[0] ?? null;
  /** La dependiente ligada a la farmacia, o la gestión. Número completo: ella, administración, gerencia y finanzas. */
  async function verFarmacia(actor, farmaciaId) {
    const f = await data.get('farmacias', String(farmaciaId ?? actor?.farmaciaId ?? ''));
    if (!f) throw new HttpError(404, 'La farmacia no existe.');
    const suya = activo(actor) && actor.role === 'dependiente' && actor.farmaciaId === f.id;
    if (!suya && !(activo(actor) && [...VEN_COMPLETO, 'supervisor'].includes(actor.role))) throw new HttpError(403, 'No tienes permiso para ver esta cuenta.');
    return { farmacia: { id: f.id, nombre: f.nombre, municipio: f.municipio, provincia: f.provincia }, cuenta: vista(await deFarmacia(f.id), suya || VEN_COMPLETO.includes(actor.role)), titularSugerido: f.nombre, bancos: BANCOS_MEDICO, tipos: TIPOS_CUENTA };
  }
  async function guardarFarmacia(actor, farmaciaId, input = {}) {
    const f = await data.get('farmacias', String(farmaciaId ?? actor?.farmaciaId ?? ''));
    if (!f) throw new HttpError(404, 'La farmacia no existe.');
    const suya = activo(actor) && actor.role === 'dependiente' && actor.farmaciaId === f.id;
    if (!suya && !(activo(actor) && VEN_COMPLETO.includes(actor.role))) throw new HttpError(403, 'Solo la farmacia, finanzas, la gerencia o la administración registran la cuenta de la farmacia.');
    const e = {};
    if (!BANCOS_MEDICO[input.banco]) e.banco = 'Elige el banco.';
    if (!TIPOS_CUENTA[input.tipo]) e.tipo = 'Elige si la cuenta es de ahorro o corriente.';
    const numero = String(input.numero ?? '').replace(/[\s-]/g, '');
    if (!/^\d{6,20}$/.test(numero)) e.numero = 'Escribe el número de cuenta, solo dígitos (entre 6 y 20).';
    const titular = normalizeName(input.titular) || f.nombre;
    if (titular.length < 3) e.titular = 'Escribe el nombre del titular de la cuenta.';
    const correo = String(input.correo ?? '').trim().toLowerCase();
    if (correo && errorCorreo(correo)) e.correo = errorCorreo(correo);
    // RNC (9 dígitos) o cédula (11) del titular
    const identificacion = String(input.identificacion ?? '').toUpperCase().replace(/[\s-]/g, '');
    if (identificacion && !/^(\d{9}|\d{11})$/.test(identificacion)) e.identificacion = 'Escribe el RNC (9 dígitos) o la cédula (11 dígitos) del titular.';
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    const antes = await deFarmacia(f.id);
    const datos = { farmaciaId: f.id, banco: input.banco, tipo: input.tipo, numero, titular: titular.slice(0, 120), correo: correo || '', identificacion: identificacion || null, actualizadoPor: actor.id };
    const c = antes ? await data.update('cuentasBanco', antes.id, datos) : await data.insert('cuentasBanco', datos);
    await audit({ actorId: actor.id, action: antes ? 'cuenta_banco_farmacia_actualizada' : 'cuenta_banco_farmacia_registrada', entity: 'cuenta_banco', entityId: c.id,
      before: antes ? { banco: antes.banco, tipo: antes.tipo, numero: enmascarar(antes.numero) } : null, after: { farmaciaId: f.id, banco: c.banco, tipo: c.tipo, numero: enmascarar(c.numero) } });
    return vista(c, true);
  }
  return { ver, guardar, listar, verMedico, guardarMedico, correoMedico, verFarmacia, guardarFarmacia, cuentaFarmacia: deFarmacia };
}
