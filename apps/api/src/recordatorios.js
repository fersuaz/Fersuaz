/**
 * Correos programados (y su aviso en la campana):
 * - Lunes 8:00 a. m. (hora de Santo Domingo): a cada usuario activo, lo que le falta para completar su cuenta.
 * - Cada día 8:00 a. m.: a cada médico con cuenta, el resumen de sus recetas aprobadas el día anterior.
 * - Cada día 8:00 a. m.: felicitación de cumpleaños y aviso a la gestión (ese día y 7 días antes).
 * - Día 18, 8:00 a. m.: aviso a la gestión de que Close Up se actualizó.
 * - Cada día 8:00 a. m.: aviso al equipo de la reunión de cierre de mes (7 días antes, 1 día antes y el mismo día).
 * - De lunes a viernes, 8:00 a. m.: a quien cargó recetas o vouchers con datos por completar, cuántos le faltan
 *   (campana todos los días; también por correo los lunes).
 * Cada tarea corre una sola vez por día o semana: la fecha de la última corrida queda en `configuracion`.
 */
import { STATUS } from './roles.js';
import { hoyRD } from './periodos.js';
import { faltaParaContar } from './comercial.js';

const DIAS_SEMANA = 6; // no repetir el recordatorio de pendientes antes de 6 días
const sinTilde = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
// Nombres femeninos frecuentes que no terminan en "a" (para el saludo Dra.).
const FEMENINOS = new Set(['carmen', 'isabel', 'raquel', 'ruth', 'mercedes', 'dolores', 'pilar', 'beatriz', 'ines', 'luz', 'rosario', 'consuelo', 'milagros', 'ivelisse', 'yokasta', 'yaniris', 'miledys', 'arelis', 'yudelkis', 'yuderkis', 'nairobi', 'lourdes', 'belen', 'soledad', 'esther', 'ester', 'noemi', 'abigail', 'maribel', 'mabel', 'rachel', 'evelyn', 'jocelyn', 'karen', 'lisbeth', 'elizabeth', 'yanet', 'janet', 'yaneris', 'dilcia', 'ingrid', 'astrid', 'iris', 'gladys', 'nelly', 'sugey', 'yamel', 'yenny', 'jenny', 'nancy', 'cristel', 'raiza', 'mayelin', 'yamilet', 'yaquelin', 'jacqueline', 'madeline', 'rosmery', 'marisol', 'sol', 'flor', 'nieves', 'aracelis', 'arleny', 'darleny', 'yeimy', 'kenia', 'leidy', 'heidy']);
const MASCULINOS_A = new Set(['luca', 'joshua', 'bautista', 'nikita', 'santana']);

/** "Dr." o "Dra." para el saludo: lo que diga su ficha o, si no, por su primer nombre. */
export function tratamientoDe(m) {
  if (m?.tratamiento === 'Dr.' || m?.tratamiento === 'Dra.') return m.tratamiento;
  const n = sinTilde(String(m?.nombre ?? '').replace(/^(dra?|doctora?)\.?\s+/i, '')).split(/\s+/)[0] ?? '';
  if (!n) return 'Dr.';
  if (FEMENINOS.has(n)) return 'Dra.';
  if (MASCULINOS_A.has(n)) return 'Dr.';
  return /a$/.test(n) ? 'Dra.' : 'Dr.';
}
/** "Dra. Ana Pérez Gómez": tratamiento + el nombre completo como está registrado (sin adivinar cuál es el apellido). */
export function saludoMedico(m) {
  const nombre = String(m?.nombre ?? '').replace(/^(dra?|doctora?)\.?\s+/i, '').replace(/\s+/g, ' ').trim();
  return `${tratamientoDe(m)} ${nombre}`.trim();
}

/** Lo que le falta a un usuario para completar su cuenta (lista de textos; vacía si no le falta nada). */
export async function pendientesDe(u, { data }) {
  const out = [];
  if (u.debeCambiarClave) out.push('Cambiar tu contraseña temporal por una propia.');
  const fichaMed = u.role === 'medico' ? (await data.list('medicos')).find((x) => x.usuarioId === u.id) : null;
  if (!u.sexo && !(fichaMed?.tratamiento)) out.push(u.role === 'medico' ? 'Elegir si te saludamos como Dr. o Dra. (Mi perfil).' : 'Elegir si te saludamos como Sr. o Sra. (Mi cuenta).');
  if (u.role === 'dependiente') {
    if (!u.farmaciaId) out.push('Ligar tu cuenta a tu farmacia (pídeselo a tu supervisor si no aparece).');
    if (!(await data.list('cuentasBanco', { usuarioId: u.id })).length) out.push('Agregar tu cuenta de banco para recibir tu comisión (Mi cuenta de banco).');
  }
  if (u.role === 'medico') {
    const m = (await data.list('medicos')).find((x) => x.usuarioId === u.id) ?? null;
    const banco = (await data.list('cuentasBanco', { usuarioId: u.id })).length || (m && (await data.list('cuentasBanco', { medicoId: m.id })).length);
    if (!banco) out.push('Agregar tu cuenta de banco para recibir tus aportes (Mi cuenta de banco).');
    if (m && (!m.especialidad || m.especialidad === 'Por confirmar')) out.push('Confirmar tu especialidad en Mi perfil.');
    if (m && !m.establecimientoId && !(m.lugares ?? []).length) out.push('Agregar los lugares donde trabajas en Mi perfil.');
    if (m && !m.telefono) out.push('Agregar tu teléfono en Mi perfil.');
  }
  // La foto de perfil del representante es opcional: no se pide (se sube en Mi cuenta si quiere).
  return out;
}

/** ¿Es el primer día laboral (lunes a viernes) del mes? El 1 si cae entre semana; si no, el lunes 2 o 3. */
export function esPrimerDiaLaboral(dia) {
  const d = new Date(`${dia}T12:00:00Z`); const n = d.getUTCDate(); const sem = d.getUTCDay(); // 0 domingo, 6 sábado
  if (sem === 0 || sem === 6) return false;
  return n === 1 || (sem === 1 && (n === 2 || n === 3));
}

export function createRecordatorios({ closeUpAuto = null, data, users, notificar, notificarRoles = async () => {}, hoy, ahora = () => new Date(), calendario = null, cumpleanos = null, inventario = null, cierres = null, vouchers = null, pagos = null, envioLote = null, correoPendiente = null, salud = null }) {
  const activo = (u) => u?.status === STATUS.ACTIVO;
  async function ultima(clave) { const [c] = await data.list('configuracion', { clave }); return c ?? null; }
  async function marcar(clave, valor) {
    const c = await ultima(clave);
    if (c) await data.update('configuracion', c.id, { valor: { fecha: valor } }); else await data.insert('configuracion', { clave, valor: { fecha: valor } });
  }

  /** Recordatorio semanal de pendientes. No repite a quien ya lo recibió en los últimos 6 días. */
  async function pendientesSemanal() {
    const desde = new Date(ahora().getTime() - DIAS_SEMANA * 864e5).toISOString();
    const recientes = new Set((await data.list('notificaciones')).filter((x) => x.tipo === 'pendientes' && String(x.createdAt instanceof Date ? x.createdAt.toISOString() : x.createdAt) >= desde).map((x) => x.usuarioId));
    let enviados = 0;
    for (const u of (await users.listUsers()).filter(activo)) {
      if (recientes.has(u.id)) continue;
      const xs = await pendientesDe(u, { data });
      if (!xs.length) continue;
      const m = u.role === 'medico' ? (await data.list('medicos')).find((x) => x.usuarioId === u.id) : null;
      await notificar(u.id, { tipo: 'pendientes', titulo: xs.length === 1 ? 'Te falta un paso para completar tu cuenta' : `Te faltan ${xs.length} pasos para completar tu cuenta`,
        texto: `Para que todo funcione bien (pagos, comisiones y avisos), completa esto en FERSUAZ.NET:\n\n${xs.map((x) => `• ${x}`).join('\n')}\n\nToma menos de cinco minutos. ¡Gracias!`, enlace: '#inicio', ...(m ? { saludo: saludoMedico(m) } : {}) });
      enviados++;
    }
    return { enviados };
  }

  /**
   * Recordatorio de datos por completar: recetas de representantes sin médico, lugar, paciente o medicamentos,
   * y vouchers pendientes de dependientes sin medicamentos. Nada de eso es obligatorio al subir, pero se recuerda.
   */
  async function datosPendientes({ conCorreo = false } = {}) {
    const porUsuario = new Map();
    const sumar = (id, clave) => { if (!id) return; const x = porUsuario.get(id) ?? { recetas: 0, vouchers: 0, noCuentan: 0, falta: new Map() }; x[clave]++; porUsuario.set(id, x); return x; };
    for (const r of await data.list('recetas')) {
      if (!r.promotoraId) continue; // las de los médicos no aplican
      // Solo se recuerda lo que hace que no cuente: establecimiento y medicamentos (médico y paciente son opcionales).
      if (['rechazada', 'anulada'].includes(r.estado)) continue;
      const f = faltaParaContar(r); if (!f.length) continue;
      const x = sumar(r.cargadoPor ?? r.promotoraId, 'recetas'); for (const k of f) x.falta.set(k, (x.falta.get(k) ?? 0) + 1);
    }
    for (const v of await data.list('vouchers')) if ((v.estado ?? 'pendiente') === 'pendiente' && !(v.items ?? []).length) sumar(v.dependienteId, 'vouchers');
    let enviados = 0;
    for (const [id, x] of porUsuario) {
      const u = await users.findUserById(id); if (!activo(u) || !['representante', 'dependiente'].includes(u.role)) continue;
      const partes = [];
      if (x.recetas) partes.push(`• ${x.recetas} receta${x.recetas === 1 ? '' : 's'} que todavía no te cuenta${x.recetas === 1 ? '' : 'n'} (${[...x.falta].map(([k, n]) => `${n} sin ${k}`).join(', ')}). Cuentan cuando tienen el establecimiento y los medicamentos.`);
      if (x.vouchers) partes.push(`• ${x.vouchers} voucher${x.vouchers === 1 ? '' : 's'} sin medicamentos.`);
      const total = x.recetas + x.vouchers;
      await notificar(id, { tipo: 'datos_pendientes', titulo: total === 1 ? 'Tienes un registro por completar' : `Tienes ${total} registros por completar`,
        texto: `No era obligatorio ponerlo todo al subir, pero ahora toca completarlo para que tus indicadores y tus comisiones salgan bien:\n\n${partes.join('\n')}\n\nEntra a FERSUAZ.NET y toca "Completar datos".`,
        enlace: x.recetas ? '#misRecetas?faltan=1' : '#misVouchers?faltan=1' }, { conCorreo });
      enviados++;
    }
    return { enviados };
  }

  /** Resumen diario para cada médico con cuenta: recetas aprobadas el día anterior. */
  async function resumenMedicos(fecha) {
    const recetas = (await data.list('recetas')).filter((r) => r.estado === 'aprobada' && String(r.decididoAt ?? '').slice(0, 10) === fecha && r.medicoId);
    const porMedico = new Map(); for (const r of recetas) { if (!porMedico.has(r.medicoId)) porMedico.set(r.medicoId, []); porMedico.get(r.medicoId).push(r); }
    let enviados = 0;
    for (const [medicoId, rs] of porMedico) {
      const m = await data.get('medicos', medicoId);
      if (!m?.usuarioId) continue;
      const u = await users.findUserById(m.usuarioId); if (!activo(u)) continue;
      const cajas = new Map();
      for (const r of rs) for (const i of r.items ?? []) cajas.set(i.medicamento, (cajas.get(i.medicamento) ?? 0) + (Number(i.cajas ?? i.unidades) || 0));
      const lista = [...cajas].sort((a, b) => b[1] - a[1]).map(([n, c]) => `• ${n}: ${c.toLocaleString('es-DO')} caja(s)`).join('\n');
      await notificar(u.id, { tipo: 'recetas_resumen', titulo: rs.length === 1 ? 'Se aprobó una receta tuya' : `Se aprobaron ${rs.length} recetas tuyas`,
        texto: `Gracias por confiar en FERSUAZ. Ayer se aprobaron ${rs.length === 1 ? 'una receta tuya' : `${rs.length} recetas tuyas`}:\n\n${lista}\n\nCuentan para tus aportes del mes. Puedes ver el detalle en Mis aportes.`, enlace: '#misAportes', saludo: saludoMedico(m) });
      enviados++;
    }
    return { enviados, recetas: recetas.length };
  }

  /**
   * Cierre de mes: el día 25, dos días antes del último y el último día, se recuerda a dependientes, encargados y
   * representantes que lo del mes solo se carga hasta el último día; después el sistema lo rechaza.
   */
  async function cierreMes(h, { conCorreo = false } = {}) {
    const [a, m] = h.split('-').map(Number);
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    const mes = new Intl.DateTimeFormat('es-DO', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(a, m - 1, 15)));
    const quedan = ultimo - Number(h.slice(8, 10));
    const cuando = quedan === 0 ? 'hoy' : quedan === 1 ? 'mañana' : `el ${ultimo} de ${mes}`;
    const dias = quedan === 0 ? 'Hoy es el último día' : `Quedan ${quedan + 1} días`;
    let enviados = 0;
    for (const u of (await users.listUsers()).filter(activo)) {
      let msg = null;
      if (u.role === 'dependiente' && u.position === 'Encargado') msg = { titulo: `${dias} para el reporte de ${mes}`, texto: `El mes cierra ${cuando}. Sube el reporte de ventas de ${mes} de tu farmacia (PDF o Excel) antes de que termine.`, enlace: '#reporte' };
      else if (u.role === 'dependiente') msg = { titulo: `${dias} para cargar tus vouchers de ${mes}`, texto: `El mes cierra ${cuando}. Los vouchers de ${mes} solo se cargan hasta ese día; después el sistema los rechaza. Revisa que todos tengan sus medicamentos.`, enlace: '#voucher' };
      else if (u.role === 'representante') msg = { titulo: `${dias} para cargar lo de ${mes}`, texto: `El mes cierra ${cuando}. Carga tus recetas${['Vendedor', 'PVC', 'Visitador', 'Promotora'].includes(u.position) ? ' y vouchers' : ''} de ${mes} y completa las que les falten datos: solo lo aprobado cuenta para tus metas.`, enlace: '#receta' };
      if (!msg) continue;
      await notificar(u.id, { tipo: 'cierre_mes', ...msg }, { conCorreo });
      enviados++;
    }
    return { enviados };
  }

  /** Revisa la hora (Santo Domingo) y corre lo que toque. Pensado para llamarse cada pocos minutos. */
  async function revisar() {
    const h = hoy(); // AAAA-MM-DD en Santo Domingo
    const horaRD = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Santo_Domingo', hour: '2-digit', hour12: false }).format(ahora()));
    if (horaRD < 8) return { corrio: [] };
    const corrio = [];
    if ((await ultima('correo_resumen_medicos'))?.valor?.fecha !== h) {
      await marcar('correo_resumen_medicos', h);
      const ayer = new Date(`${h}T12:00:00Z`); ayer.setUTCDate(ayer.getUTCDate() - 1);
      corrio.push(['resumenMedicos', await resumenMedicos(ayer.toISOString().slice(0, 10))]);
    }
    const lunes = new Date(`${h}T12:00:00Z`).getUTCDay() === 1;
    if (lunes && (await ultima('correo_pendientes'))?.valor?.fecha !== h) {
      await marcar('correo_pendientes', h);
      corrio.push(['pendientesSemanal', await pendientesSemanal()]);
    }
    // Lunes: a la promotora y al visitador, las farmacias con productos colocados que tocan contar.
    if (lunes && inventario && (await ultima('aviso_inventario_semanal'))?.valor?.fecha !== h) {
      await marcar('aviso_inventario_semanal', h);
      corrio.push(['inventarioSemanal', await inventario.avisoSinContar()]);
    }
    // De lunes a viernes: recordatorio de datos por completar (campana; el lunes también por correo).
    const diaSemana = new Date(`${h}T12:00:00Z`).getUTCDay();
    if (diaSemana >= 1 && diaSemana <= 5 && (await ultima('aviso_datos_pendientes'))?.valor?.fecha !== h) {
      await marcar('aviso_datos_pendientes', h);
      corrio.push(['datosPendientes', await datosPendientes({ conCorreo: lunes })]);
    }
    // Todos los días: alertas del calendario corporativo (30, 15, 7, 3, 1 días antes y el mismo día).
    if (calendario && (await ultima('aviso_calendario'))?.valor?.fecha !== h) {
      await marcar('aviso_calendario', h);
      corrio.push(['calendario', await calendario.alertas()]);
    }
    // Todos los días: felicitación de cumpleaños y aviso a la gestión (el mismo día y 7 días antes, para el obsequio).
    if (cumpleanos && (await ultima('aviso_cumpleanos'))?.valor?.fecha !== h) {
      await marcar('aviso_cumpleanos', h);
      corrio.push(['cumpleanos', await cumpleanos.revisarDia()]);
    }
    // Todos los días: aviso de la reunión de cierre de mes (7 días antes, 1 día antes y el mismo día).
    if (cierres && (await ultima('aviso_reunion_cierre'))?.valor?.fecha !== h) {
      await marcar('aviso_reunion_cierre', h);
      corrio.push(['reunionCierre', await cierres.avisosCierre()]);
    }
    // Días 25, último menos 2 y último día del mes: recordatorio de cierre (el 25 también por correo).
    const ultimoDia = new Date(Date.UTC(Number(h.slice(0, 4)), Number(h.slice(5, 7)), 0)).getUTCDate();
    const diaMes = Number(h.slice(8, 10));
    if ([25, ultimoDia - 2, ultimoDia].includes(diaMes) && (await ultima('aviso_cierre_mes'))?.valor?.fecha !== h) {
      await marcar('aviso_cierre_mes', h);
      corrio.push(['cierreMes', await cierreMes(h, { conCorreo: diaMes === 25 })]);
    }
    // Lote de pagos: el primer día laboral del mes (el 1 si cae de lunes a viernes; si cae sábado o domingo, el lunes
    // siguiente) se avisa a finanzas que el lote está armado. Solo avisa: los pagos los hace finanzas.
    if (pagos && esPrimerDiaLaboral(h) && (await ultima('aviso_lote_pagos'))?.valor?.fecha !== h) {
      await marcar('aviso_lote_pagos', h);
      const r = await pagos.resumenLote();
      if (r.n) {
        const RD = (x) => `RD$${x.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        const partes = [r.porTipo.medico && `${r.porTipo.medico} a médicos`, r.porTipo.dependiente && `${r.porTipo.dependiente} a dependientes`, r.porTipo.farmacia && `${r.porTipo.farmacia} a farmacias`].filter(Boolean).join(', ');
        const np = r.n === 1 ? '1 pago' : `${r.n} pagos`;
        await notificarRoles(['finanzas'], { tipo: 'lote_pagos', titulo: `Lote de pagos listo: ${np} por ${RD(r.total)}`,
          texto: `Ya está armado con todo lo aprobado: ${partes}.${r.sinCuenta ? ` ${r.sinCuenta} no tienen cuenta de banco todavía; esos no se pueden pagar hasta que la agreguen.` : ''} Revísalo en «Por pagar» y paga en lote.`,
          enlace: '#finPorPagar' }, { conCorreo: true });
      }
      // Directivos: el PDF y el Excel del lote (completos y pendientes de cuenta), si hay correos en la lista.
      const env = envioLote && r.n ? await envioLote().catch((e) => ({ enviados: 0, error: e.message })) : null;
      corrio.push(['lotePagos', { pagos: r.n, total: r.total, ...(env ? { directivos: env.enviados } : {}) }]);
    }
    // Día 20 de cada mes (Close-Up se actualiza el 18): con el último archivo aplicado se llena el Close Up de cada
    // médico del programa, buscándolo por su matrícula. Queda guardado sin enviar y la gestión recibe un aviso.
    if (closeUpAuto?.llenar && diaMes === 20 && (await ultima('closeup_llenado_dia20'))?.valor?.fecha !== h) {
      await marcar('closeup_llenado_dia20', h);
      corrio.push(['closeupDia20', await closeUpAuto.llenar(null, { avisar: true }).catch((e) => ({ error: e.message }))]);
    }
    // Día 1 de cada mes: los vouchers pendientes fuera de su período se rechazan solos (antes era un botón).
    // La gestión recibe un aviso con cuántos fueron. Desactivar: VOUCHERS_AUTO=off en el servidor.
    if (vouchers && h.slice(8, 10) === '01' && (await ultima('rechazo_fuera_periodo'))?.valor?.fecha !== h) {
      await marcar('rechazo_fuera_periodo', h);
      const r = await vouchers.rechazarFueraPeriodoAutomatico();
      // Un solo aviso por dependiente, con cada voucher y su motivo.
      for (const [id, vs] of r.porDependiente ?? []) {
        const lineas = vs.slice(0, 10).map((v) => `• ${v.fecha}, RD$${v.total.toLocaleString('es-DO', { minimumFractionDigits: 2 })}: ${v.motivo}`).join('\n');
        await notificar(id, { tipo: 'voucher', titulo: vs.length === 1 ? 'Se rechazó un voucher fuera de su período' : `Se rechazaron ${vs.length} vouchers fuera de su período`,
          texto: `Cada mes solo se cargan vouchers de ese mes, del día 1 al último día.\n\n${lineas}${vs.length > 10 ? `\n• y ${vs.length - 10} más.` : ''}`, enlace: '#misVouchers' });
      }
      if (r.rechazados || r.errores.length) {
        await notificarRoles(['administrador', 'gerencia'], { tipo: 'vouchers_fuera_periodo', titulo: `Se rechazaron ${r.rechazados} voucher(s) fuera de su período`,
          texto: `Como cada día 1, el sistema rechazó los vouchers pendientes que eran de otro mes o anteriores al 1 de noviembre de 2026. Cada dependiente recibió el motivo en su campana.${r.errores.length ? ` ${r.errores.length} no se pudieron rechazar; revísalos en Revisión.` : ''}`,
          enlace: '#revisionGlobal?tipo=vouchers' });
      }
      corrio.push(['rechazoFueraPeriodo', { rechazados: r.rechazados, errores: r.errores.length }]);
    }
    // Correo sin confirmar: aviso en la campana a los 3 y a los 7 días de crear la cuenta (no por correo: si la dirección
    // está mal, el correo rebota y daña el envío de todos). Los lunes, la gestión recibe cuántos siguen sin confirmar.
    if (correoPendiente && (await ultima('aviso_correo_sin_confirmar'))?.valor?.fecha !== h) {
      await marcar('aviso_correo_sin_confirmar', h);
      const dia0 = Date.parse(`${h}T12:00:00Z`);
      const pend = [];
      for (const u of (await users.listUsers()).filter(activo)) if (await correoPendiente(u)) pend.push(u);
      let avisados = 0;
      for (const u of pend) {
        const dias = Math.round((dia0 - Date.parse(`${hoyRD(new Date(u.createdAt))}T12:00:00Z`)) / 86400000);
        if (dias !== 3 && dias !== 7) continue;
        await notificar(u.id, { tipo: 'correo_sin_confirmar', titulo: 'Confirma tu correo', texto: `Tu correo ${u.email} todavía no está confirmado. Entra a Mi cuenta y toca «Enviar código»: llega en un minuto. Si el correo está mal, corrígelo ahí mismo. Sin correo confirmado no te llegan los avisos de pagos.`, enlace: '#cuenta' });
        avisados++;
      }
      const viejos = pend.filter((u) => Date.parse(u.createdAt) <= dia0 - 7 * 86400000);
      const lunes = new Date(dia0).getUTCDay() === 1;
      if (lunes && viejos.length) {
        await notificarRoles(['administrador', 'gerencia'], { tipo: 'correo_sin_confirmar', titulo: `${viejos.length} cuenta(s) llevan más de 7 días sin confirmar el correo`,
          texto: 'Puede que el correo esté mal escrito. En «Equipo → Cuentas» puedes ver quiénes son y corregirlo.', enlace: '#solicitudes' });
      }
      corrio.push(['correoSinConfirmar', { avisados, masDe7Dias: viejos.length, gestion: lunes && viejos.length > 0 }]);
    }
    // Salud del sistema: cada mañana, resumen de ayer; aviso a la administración solo si algo pasó del límite.
    if (salud && (await ultima('salud_sistema'))?.valor?.fecha !== h) {
      await marcar('salud_sistema', h);
      corrio.push(['salud', await salud.revisarDiario(h, notificarRoles)]);
    }
    // Día 18: Close Up se actualizó; aviso a la administración y la gerencia para registrar y enviar los reportes.
    if (h.slice(8, 10) === '18' && (await ultima('aviso_closeup'))?.valor?.fecha !== h) {
      await marcar('aviso_closeup', h);
      await notificarRoles(['administrador', 'gerencia'], { tipo: 'closeup', titulo: 'Close Up se actualizó hoy', texto: 'Registra el porcentaje de prescripción de cada médico por categoría (C1 a C7) y envíales su reporte. Los de aporte anual van primero.', enlace: `#closeUp?mes=${h.slice(0, 7)}` });
      corrio.push(['avisoCloseUp', { enviado: true }]);
    }
    return { corrio };
  }
  return { pendientesSemanal, resumenMedicos, datosPendientes, cierreMes, revisar };
}
