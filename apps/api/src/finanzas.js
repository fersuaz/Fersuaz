import { createPagosExcluidos, claveBeneficiario } from './pagos-excluidos.js';
// Panel de finanzas: todo lo que hay que pagar (aportes a médicos y reportes a farmacias), lo pendiente, el
// historial de pagos, lo que toca hacer hoy y la trazabilidad de lo que hace cada quien.
// Lee de los módulos de aportes y de reportes de farmacia: no calcula montos por su cuenta.
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { retencion } from './aportes-calculo.js';
import { hoyRD } from './periodos.js';
import { enmascarar, BANCOS_MEDICO, TIPOS_CUENTA } from './banco.js';
import { comisionReporte } from './reportes-farmacia.js';

const VEN = ['finanzas', 'administrador', 'gerencia'];
/** Acciones que forman la trazabilidad de pagos. */
export const ACCIONES_FINANZAS = ['aporte_pagado', 'pagos_en_lote', 'reporte_farmacia_pagado', 'comision_pagada', 'finanzas_reporte_bancario', 'cuenta_banco_medico_registrada', 'cuenta_banco_medico_actualizada',
  'cuenta_banco_farmacia_registrada', 'cuenta_banco_farmacia_actualizada', 'reporte_farmacia_aprobado', 'reporte_farmacia_rechazado', 'finanzas_cuenta_vista'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** 2026-11-01 → 1 nov 2026 */
const fc = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MESES[m - 1]} ${y}`; };
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const fmtPct = (p) => (p == null ? '' : `${Number(p).toLocaleString('es-DO', { maximumFractionDigits: 2 })} %`);
const sumarDias = (iso, d) => new Date(Date.parse(`${iso}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);

const sinTildes = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
/**
 * Cuentas de banco como las usa finanzas. Además de las guardadas para una farmacia o un médico, cuenta las que la
 * persona guardó en "Tu cuenta de banco" (por usuario):
 * - La de un médico con cuenta en el portal vale como cuenta del médico.
 * - La de una dependiente vale como cuenta de su farmacia solo si está a nombre de la farmacia (el titular dice
 *   "Farmacia" o el nombre de la farmacia); si está a nombre de la persona, es solo suya.
 * Una cuenta guardada directamente para la farmacia o el médico siempre tiene prioridad.
 */
export function cuentasEfectivas(cuentas, { usuarios = [], medicos = [], farmacias = [] } = {}) {
  const out = [...cuentas];
  const conMed = new Set(cuentas.filter((c) => c.medicoId).map((c) => c.medicoId));
  const conFar = new Set(cuentas.filter((c) => c.farmaciaId).map((c) => c.farmaciaId));
  const U = new Map(usuarios.map((u) => [u.id, u])); const F = new Map(farmacias.map((f) => [f.id, f]));
  const medDeUsuario = new Map(medicos.filter((m) => m.usuarioId && !m.fusionadoCon && m.estado !== 'inactivo').map((m) => [m.usuarioId, m]));
  for (const c of cuentas) {
    if (!c.usuarioId) continue;
    const u = U.get(c.usuarioId);
    const m = medDeUsuario.get(c.usuarioId);
    if (m && !conMed.has(m.id)) { out.push({ ...c, medicoId: m.id, derivada: true }); conMed.add(m.id); }
    const f = u?.role === 'dependiente' && u.farmaciaId ? F.get(u.farmaciaId) : null;
    if (f && !conFar.has(f.id)) {
      const t = sinTildes(c.titular); const nf = sinTildes(f.nombre).replace(/^FARMACIA /, '');
      if (t.includes('FARMACIA') || (nf && t.startsWith(nf))) { out.push({ ...c, farmaciaId: f.id, usuarioId: null, derivada: true }); conFar.add(f.id); }
    }
  }
  return out;
}

export function createFinanzas({ data, store, aportes, reportes, notificar = null, now = () => new Date() }) {
  /** Todas las cuentas de banco, con las de "Tu cuenta de banco" ya ubicadas (ver cuentasEfectivas). */
  async function cuentasTodas() {
    const [cs, usuarios, medicos, farmacias] = await Promise.all([data.list('cuentasBanco'), store.listUsers(), data.list('medicos'), data.list('farmacias')]);
    return cuentasEfectivas(cs, { usuarios, medicos, farmacias });
  }
  const excl = createPagosExcluidos({ data, audit: (e) => store.addAudit(e), now });
  const permitir = (u) => { if (!(u?.status === STATUS.ACTIVO && VEN.includes(u.role))) throw new HttpError(403, 'Esta sección es de finanzas.'); };

  /** Todo lo que hay que pagar, en una sola lista: médicos (aportes) y farmacias (reportes aprobados). */
  async function porPagar(actor) {
    const hoy = hoyRD(now());
    const [{ items: parts }, reps, cuentas, medicos] = await Promise.all([aportes.listar(actor), reportes.listar(actor, { estado: 'aprobado' }), cuentasTodas(), data.list('medicos')]);
    const conCuentaMed = new Set(cuentas.filter((c) => c.medicoId).map((c) => c.medicoId));
    const conCuentaFar = new Set(cuentas.filter((c) => c.farmaciaId).map((c) => c.farmaciaId));
    const M = new Map(medicos.map((m) => [m.id, m]));
    const filas = [];
    for (const p of parts) {
      if (p.estadoManual === 'suspendido') continue;
      for (const x of p.porPagar ?? []) {
        const { isr, neto } = retencion(x.monto, x.isrPct);
        const m = M.get(p.medicoId);
        filas.push({ id: `aporte:${p.id}:${x.clave}`, tipo: 'medico', participacionId: p.id, medicoId: p.medicoId, clave: x.clave, beneficiario: p.medico, detalle: [p.especialidad, m?.municipio && m.municipio !== 'Por confirmar' ? m.municipio : null].filter(Boolean).join(' · '),
          modalidad: p.tipo, concepto: x.titulo, monto: r2(x.monto), isr, neto, isrPct: x.isrPct ?? 0, desde: x.desde ?? null, listo: Boolean(x.listo), conCuenta: conCuentaMed.has(p.medicoId), item: x });
      }
    }
    for (const r of reps) {
      if (r.estado !== 'aprobado' || r.pagado) continue;
      filas.push({ id: `reporte:${r.id}`, tipo: 'farmacia', reporteId: r.id, farmaciaId: r.farmaciaId, beneficiario: r.farmacia, detalle: [r.municipio, r.provincia].filter(Boolean).join(', '),
        concepto: `Comisión ${fmtPct(r.comisionPct)} del reporte del ${fc(r.desde)} al ${fc(r.hasta)}`, ventas: r2(r.montoAprobado), pct: r.comisionPct, monto: r2(r.comision), isr: 0, neto: r2(r.comision), desde: String(r.decididoAt ?? r.createdAt).slice(0, 10), listo: true, conCuenta: conCuentaFar.has(r.farmaciaId), reporte: r });
    }
    // Comisiones de dependientes: los períodos cerrados sin pagar y lo acumulado (aprobado, sin cerrar ni pagar).
    for (const x of await comisionesPorPagar(cuentas)) filas.push(x);
    for (const x of await comisionesAbiertas(cuentas)) if (x.listo) filas.push(x);
    // Lo más antiguo primero: es lo que lleva más tiempo esperando.
    filas.sort((a, b) => String(a.desde ?? '').localeCompare(String(b.desde ?? '')) || a.beneficiario.localeCompare(b.beneficiario, 'es'));
    const fuera = await excl.claves();
    for (let i = filas.length - 1; i >= 0; i--) if (fuera.has(claveBeneficiario(filas[i]))) filas.splice(i, 1);
    for (const f of filas) f.diasEsperando = f.listo && f.desde ? Math.max(0, Math.round((Date.parse(`${hoy}T12:00:00Z`) - Date.parse(`${f.desde}T12:00:00Z`)) / 86400000)) : null;
    return filas;
  }

  /** Historial de todos los pagos registrados (aportes y reportes), del más reciente al más antiguo. */
  async function pagos() {
    const [ap, parts, reps, medicos, farmacias, us] = await Promise.all([data.list('aportePagos'), data.list('aporteParticipaciones'), data.list('reportesFarmacia'), data.list('medicos'), data.list('farmacias'), store.listUsers()]);
    const P = new Map(parts.map((p) => [p.id, p])); const M = new Map(medicos.map((m) => [m.id, m])); const F = new Map(farmacias.map((f) => [f.id, f])); const U = new Map(us.map((u) => [u.id, u.fullName]));
    const out = ap.map((x) => { const p = P.get(x.participacionId); return { id: `aporte:${x.id}`, tipo: 'medico', fecha: x.createdAt, beneficiario: M.get(p?.medicoId)?.nombre ?? 'Médico', participacionId: x.participacionId,
      modalidad: x.tipo, concepto: x.detalle?.titulo ?? x.clave, monto: r2(x.monto), isr: r2(x.isr ?? 0), neto: r2(x.neto ?? x.monto), referencia: x.referencia ?? null, pagadoPor: U.get(x.pagadoPor) ?? '' }; });
    for (const r of reps.filter((y) => y.pagadoAt)) out.push({ id: `reporte:${r.id}`, tipo: 'farmacia', fecha: r.pagadoAt, beneficiario: F.get(r.farmaciaId)?.nombre ?? 'Farmacia', reporteId: r.id,
      concepto: `Comisión del reporte del ${fc(r.desde)} al ${fc(r.hasta)}`, ventas: r2(r.montoAprobado), pct: r.comisionPct != null ? Number(r.comisionPct) : null,
      ...(() => { const pagado = r.montoPagado != null ? Number(r.montoPagado) : Number(r.montoAprobado); return { monto: r2(pagado), neto: r2(pagado) }; })(), isr: 0, referencia: r.pagoReferencia ?? null, pagadoPor: U.get(r.pagadoPor) ?? '', cuenta: r.pagoCuenta?.numero ?? null });
    const [cierres, farmacias2] = [await data.list('cierres'), farmacias];
    const F2 = new Map(farmacias2.map((f) => [f.id, f])); const UU = new Map(us.map((u) => [u.id, u]));
    for (const c of cierres.filter((y) => y.pagadoAt)) {
      const d = UU.get(c.dependienteId);
      out.push({ id: `comision:${c.id}`, tipo: 'dependiente', fecha: c.pagadoAt, beneficiario: c.pagoDestinatario === 'farmacia' ? (F2.get(d?.farmaciaId)?.nombre ?? 'Farmacia') : (d?.fullName ?? 'Dependiente'),
        dependiente: d?.fullName ?? null, destinatario: c.pagoDestinatario ?? 'dependiente', cierreId: c.id, concepto: `Comisión del ${fc(c.desde)} al ${fc(c.hasta)}`, ventas: r2(c.ventas), pct: c.porcentaje != null ? Number(c.porcentaje) : null, monto: r2(c.comision), isr: 0, neto: r2(c.comision),
        referencia: c.pagoReferencia ?? null, pagadoPor: U.get(c.pagadoPor) ?? '', cuenta: c.pagoCuenta?.numero ?? null });
    }
    return out.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  }

  /** Cuenta para pagar la comisión: la de la dependiente o la de su farmacia. */
  function cuentaComision(cuentas, dep, destinatario) {
    return destinatario === 'farmacia' ? cuentas.find((c) => c.farmaciaId && c.farmaciaId === dep?.farmaciaId) ?? null : cuentas.find((c) => c.usuarioId === dep?.id) ?? null;
  }
  async function comisionesPorPagar(cuentas) {
    const hoy = hoyRD(now());
    const [cierres, us, farmacias] = await Promise.all([data.list('cierres'), store.listUsers(), data.list('farmacias')]);
    const U = new Map(us.map((u) => [u.id, u])); const F = new Map(farmacias.map((f) => [f.id, f]));
    const out = [];
    for (const c of cierres) {
      if (c.pagadoAt || !(Number(c.comision) > 0)) continue;
      const d = U.get(c.dependienteId); const far = F.get(d?.farmaciaId);
      const propia = cuentaComision(cuentas, d, 'dependiente'); const deFarmacia = cuentaComision(cuentas, d, 'farmacia');
      out.push({ id: `comision:${c.id}`, tipo: 'dependiente', cierreId: c.id, dependienteId: c.dependienteId, farmaciaId: d?.farmaciaId ?? null, beneficiario: d?.fullName ?? 'Dependiente',
        detalle: [far?.nombre, far?.municipio].filter(Boolean).join(', '), concepto: `Comisión del ${fc(c.desde)} al ${fc(c.hasta)}`, periodo: c.periodo,
        monto: r2(c.comision), isr: 0, neto: r2(c.comision), desde: sumarDias(c.hasta, 1) <= hoy ? sumarDias(c.hasta, 1) : hoy, listo: true,
        conCuenta: Boolean(propia || deFarmacia), cuentaPropia: Boolean(propia), cuentaFarmacia: Boolean(deFarmacia), farmacia: far?.nombre ?? null });
    }
    return out;
  }
  /**
   * Comisiones en curso de dependientes: vouchers aprobados que todavía no entran en un período cerrado.
   * Se deben, pero se pagan al cerrar el período (Comisiones). % propio de la dependiente o el general.
   */
  async function comisionesAbiertas(cuentas) {
    // Solo los aprobados: los demás no generan comisión (y así no se leen los 25 000 vouchers en cada reporte).
    const [vouchers, cierres, us, farmacias, cfgs] = await Promise.all([data.list('vouchers', { estado: 'aprobado' }), data.list('cierres'), store.listUsers(), data.list('farmacias'), data.list('configuracion')]);
    const cerrados = new Set(cierres.flatMap((c) => c.voucherIds ?? []));
    const CFG = new Map(cfgs.map((c) => [c.clave, c.valor])); const general = Number(CFG.get('comision_global')?.porcentaje);
    const U = new Map(us.map((u) => [u.id, u])); const F = new Map(farmacias.map((f) => [f.id, f]));
    const por = new Map();
    for (const v of vouchers) {
      if (v.estado !== 'aprobado' || cerrados.has(v.id) || !v.dependienteId) continue;
      const items = Array.isArray(v.items) ? v.items : [];
      const venta = items.length && items.every((i) => Number.isFinite(Number(i.monto))) ? items.reduce((t, i) => t + Number(i.monto), 0) : Number(v.total) || 0;
      const x = por.get(v.dependienteId) ?? { ventas: 0, n: 0, desde: v.fecha, hasta: v.fecha, carga: v.createdAt, aprobado: v.decididoAt };
      x.ventas += venta; x.n += 1; if (String(v.fecha) < String(x.desde)) x.desde = v.fecha; if (String(v.fecha) > String(x.hasta)) x.hasta = v.fecha;
      if (String(v.createdAt ?? '') > String(x.carga ?? '')) x.carga = v.createdAt; if (String(v.decididoAt ?? '') > String(x.aprobado ?? '')) x.aprobado = v.decididoAt;
      por.set(v.dependienteId, x);
    }
    const out = [];
    for (const [id, x] of por) {
      const d = U.get(id); const far = F.get(d?.farmaciaId);
      const propio = Number(CFG.get(`comision_dep_${id}`)?.porcentaje); const pct = Number.isFinite(propio) ? propio : Number.isFinite(general) ? general : 10; // 10 % si no está configurado
      const comision = pct == null ? 0 : r2(x.ventas * pct / 100);
      const propia = cuentaComision(cuentas, d, 'dependiente'); const deFarmacia = cuentaComision(cuentas, d, 'farmacia');
      // Lo acumulado (aprobado y sin pagar) se puede pagar hoy mismo; al pagarlo, lo que se apruebe después empieza de cero.
      out.push({ id: `encurso:${id}`, tipo: 'dependiente', enCurso: true, acumulado: true, dependienteId: id, farmaciaId: d?.farmaciaId ?? null, beneficiario: d?.fullName ?? 'Dependiente',
        detalle: [far?.nombre, far?.municipio].filter(Boolean).join(', '), concepto: `Acumulado hasta hoy: ${x.n} voucher(s) aprobado(s) del ${fc(x.desde)} al ${fc(x.hasta)}${pct == null ? ' (falta configurar el %)' : ''}`,
        ventas: r2(x.ventas), pct, monto: comision, isr: 0, neto: comision, listo: comision > 0, desde: String(x.aprobado ?? x.carga ?? '').slice(0, 10) || null, fechaCargaIso: x.carga, fechaAprobacionIso: x.aprobado,
        conCuenta: Boolean(propia || deFarmacia), cuentaPropia: Boolean(propia), cuentaFarmacia: Boolean(deFarmacia), farmacia: far?.nombre ?? null, vouchers: x.n });
    }
    return out;
  }

  /**
   * Paga lo acumulado de una dependiente hasta hoy: todos sus vouchers aprobados que no están en ningún cierre quedan en
   * un cierre nuevo ("hasta el día") y se pagan. Lo que se apruebe después empieza de cero. `monto`: lo que se vio en
   * pantalla; si cambió (se aprobó otro voucher), se avisa para no pagar algo distinto.
   */
  async function pagarAcumulado(actor, dependienteId, { referencia, destinatario, monto } = {}) {
    permitir(actor);
    await excl.exigirIncluido('dependiente', dependienteId);
    const fila = (await comisionesAbiertas(await cuentasTodas())).find((x) => x.dependienteId === dependienteId);
    if (!fila || !(fila.monto > 0)) throw new HttpError(409, 'No hay nada acumulado por pagar para esa dependiente.');
    if (monto != null && Math.abs(Number(String(monto).replace(/,/g, '')) - fila.monto) > 0.004) throw new HttpError(409, `El monto cambió a RD$ ${fila.monto.toLocaleString('es-DO', { minimumFractionDigits: 2 })} (se aprobó o corrigió algún voucher). Vuelve a cargar la lista.`);
    const [vouchers, cierres] = await Promise.all([data.list('vouchers', { dependienteId }), data.list('cierres')]);
    const cerrados = new Set(cierres.flatMap((c) => c.voucherIds ?? []));
    const vs = vouchers.filter((v) => v.estado === 'aprobado' && !cerrados.has(v.id));
    const hoy = hoyRD(now());
    const c = await data.insert('cierres', { dependienteId, periodo: `hasta-${hoy}`, desde: vs.reduce((a, v) => (v.fecha < a ? v.fecha : a), vs[0].fecha), hasta: hoy,
      ventas: fila.ventas, porcentaje: fila.pct, comision: fila.monto, voucherIds: vs.map((v) => v.id), cerradoPor: actor.id });
    await store.addAudit({ actorId: actor.id, action: 'periodo_cerrado', entity: 'cierre', entityId: c.id, after: { ...c, acumulado: true } });
    return pagarComision(actor, c.id, { referencia, destinatario });
  }

  /** Registra el pago de la comisión de un período cerrado (a la dependiente o a su farmacia). No se paga dos veces. */
  async function pagarComision(actor, cierreId, { referencia, destinatario } = {}) {
    permitir(actor);
    const c = await data.get('cierres', String(cierreId));
    if (!c) throw new HttpError(404, 'Ese período de comisión no existe.');
    if (c.pagadoAt) throw new HttpError(409, 'Esa comisión ya está pagada.');
    await excl.exigirIncluido('dependiente', c.dependienteId);
    if (!(Number(c.comision) > 0)) throw new HttpError(409, 'Ese período no tiene comisión por pagar.');
    if (!['dependiente', 'farmacia'].includes(destinatario)) throw new HttpError(422, 'Elige a quién se le paga.', { destinatario: 'Elige la dependiente o la farmacia.' });
    const dep = await store.findUserById(c.dependienteId);
    const cuenta = cuentaComision(await cuentasTodas(), dep, destinatario);
    if (!cuenta) throw new HttpError(409, destinatario === 'farmacia' ? 'La farmacia no tiene cuenta de banco registrada.' : 'La dependiente no tiene cuenta de banco registrada.');
    const ref = String(referencia ?? '').trim().slice(0, 120) || null;
    const fila = await data.update('cierres', c.id, { pagadoAt: new Date(now()).toISOString(), pagadoPor: actor.id, pagoReferencia: ref, pagoDestinatario: destinatario,
      pagoCuenta: { banco: cuenta.banco, tipo: cuenta.tipo, numero: enmascarar(cuenta.numero), titular: cuenta.titular ?? null } });
    await store.addAudit({ actorId: actor.id, action: 'comision_pagada', entity: 'cierre', entityId: c.id, after: { monto: r2(c.comision), neto: r2(c.comision), destinatario, referencia: ref, cuenta: enmascarar(cuenta.numero), periodo: c.periodo } });
    // Sin montos para la dependiente (prototipo aprobado): solo "mes aprobado y completo".
    if (notificar && dep) { try { const mesTxt = new Intl.DateTimeFormat('es-DO', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(c.hasta).slice(0, 7)}-15T12:00:00Z`)); await notificar(dep.id, { tipo: 'comision', titulo: `${mesTxt[0].toUpperCase()}${mesTxt.slice(1)}: mes aprobado y completo`, texto: 'Gracias por acompañarnos un mes más. Puedes ver tus vouchers y tus meses en Mis meses.', enlace: '#misMeses' }); } catch { /* el aviso nunca bloquea el pago */ } }
    return fila;
  }

  /**
   * Reporte de pagos para el banco: por pagar (listo) o pagado, por tipo y por mes de pago. Trae los datos bancarios
   * completos (banco, tipo, número, titular, cédula) para transferir; queda constancia de quién lo abrió.
   */
  async function reporte(actor, { estado = 'por_pagar', tipo = 'todos', mes = null } = {}) {
    permitir(actor);
    const TIPOS = ['todos', 'anual', 'mensual', 'rango', 'dependiente', 'farmacia'];
    if (!TIPOS.includes(tipo)) throw new HttpError(422, 'Tipo de reporte no válido.');
    if (!['por_pagar', 'por_venir', 'todo', 'pagado'].includes(estado)) throw new HttpError(422, 'Estado no válido.');
    if (mes && !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new HttpError(422, 'Mes no válido.');
    const [cuentas, us, medicos] = await Promise.all([cuentasTodas(), store.listUsers(), data.list('medicos')]);
    const U = new Map(us.map((u) => [u.id, u])); const M = new Map(medicos.map((m) => [m.id, m]));
    const cuentaDe = (f) => f.tipo === 'medico' ? cuentas.find((c) => c.medicoId === f.medicoId)
      : f.tipo === 'farmacia' ? cuentas.find((c) => c.farmaciaId === f.farmaciaId)
        : cuentaComision(cuentas, U.get(f.dependienteId), f.destinatario ?? (f.cuentaPropia ? 'dependiente' : 'farmacia'));
    let filas;
    const pendientes = async () => { const todas = await porPagar(actor); return [...todas, ...(await comisionesAbiertas(cuentas)).filter((x) => !x.listo)]; };
    if (estado === 'por_pagar') filas = (await porPagar(actor)).filter((f) => f.listo);
    else if (estado === 'por_venir') filas = (await pendientes()).filter((f) => !f.listo);
    else if (estado === 'todo') filas = await pendientes();
    else {
      const parts = new Map((await data.list('aporteParticipaciones')).map((p) => [p.id, p]));
      const reps = new Map((await data.list('reportesFarmacia')).map((r) => [r.id, r]));
      const cierres = new Map((await data.list('cierres')).map((c) => [c.id, c]));
      filas = (await pagos()).filter((x) => !mes || String(x.fecha).slice(0, 7) === mes).map((x) => ({ ...x,
        medicoId: x.participacionId ? parts.get(x.participacionId)?.medicoId : undefined,
        farmaciaId: x.reporteId ? reps.get(x.reporteId)?.farmaciaId : undefined,
        dependienteId: x.cierreId ? cierres.get(x.cierreId)?.dependienteId : undefined }));
    }
    const fueraR = estado === 'pagado' ? new Set() : await excl.claves();
    if (fueraR.size) filas = filas.filter((f) => !fueraR.has(claveBeneficiario(f)));
    filas = filas.filter((f) => tipo === 'todos' || (tipo === 'dependiente' || tipo === 'farmacia' ? f.tipo === tipo : f.tipo === 'medico' && f.modalidad === tipo));
    const NOM = { anual: 'Aporte anual', mensual: 'Aporte mensual', rango: 'Aporte por rango' };
    // Fechas de cada pago: cuándo se cargó, cuándo se aprobó y cuándo se pagó (día en hora de Santo Domingo).
    // Vouchers: solo hacen falta para las fechas de los cierres de dependientes (y solo los aprobados están en un cierre).
    const conCierre = filas.some((f) => f.tipo === 'dependiente' && !f.enCurso);
    const [repsT, cierresT, vouchersT] = await Promise.all([data.list('reportesFarmacia'), data.list('cierres'), conCierre ? data.list('vouchers', { estado: 'aprobado' }) : []]);
    const RF = new Map(repsT.map((r) => [r.id, r])); const CI = new Map(cierresT.map((c) => [c.id, c])); const VO = new Map(vouchersT.map((v) => [v.id, v]));
    const dia = (iso) => (iso ? hoyRD(new Date(iso)) : null);
    const ultima = (xs) => xs.filter(Boolean).map(String).sort().pop() ?? null;
    const fechasDe = (f) => {
      if (f.tipo === 'farmacia') { const r = RF.get(f.reporteId); return { fechaCarga: dia(r?.createdAt), fechaAprobacion: dia(r?.decididoAt), fechaPago: dia(r?.pagadoAt) }; }
      if (f.enCurso) return { fechaCarga: dia(f.fechaCargaIso), fechaAprobacion: dia(f.fechaAprobacionIso), fechaPago: null };
      if (f.tipo === 'dependiente') {
        const c = CI.get(f.cierreId); const vs = (c?.voucherIds ?? []).map((id) => VO.get(id)).filter(Boolean);
        return { fechaCarga: dia(ultima(vs.map((v) => v.createdAt))), fechaAprobacion: dia(ultima(vs.map((v) => v.decididoAt)) ?? c?.createdAt), fechaPago: dia(c?.pagadoAt) };
      }
      return { fechaCarga: null, fechaAprobacion: estado !== 'pagado' && f.listo ? f.desde ?? null : null, fechaPago: estado === 'pagado' ? dia(f.fecha) : null };
    };
    const farmaciasT = new Map((await data.list('farmacias')).map((x) => [x.id, x]));
    const lugar = (x) => [x?.sector, x?.municipio && x.municipio !== 'Por confirmar' ? x.municipio : null, x?.provincia].filter(Boolean).join(', ') || null;
    // Perfil del beneficiario para el reporte: contacto y a quién se le registra la cuenta.
    const perfilDe = (f, c) => {
      if (f.tipo === 'medico') { const m = M.get(f.medicoId); return { tipo: 'medico', id: f.medicoId ?? null, nombre: m?.nombre ?? f.beneficiario, especialidad: m?.especialidad ?? null, centro: m?.centro ?? null, ubicacion: lugar(m), telefono: m?.telefono ?? null, correo: c?.correo ?? m?.correo ?? null }; }
      if (f.tipo === 'farmacia') { const x = farmaciasT.get(f.farmaciaId); return { tipo: 'farmacia', id: f.farmaciaId ?? null, nombre: x?.nombre ?? f.beneficiario, ubicacion: lugar(x), direccion: x?.direccion ?? null, telefono: x?.telefono ?? null, correo: c?.correo ?? null }; }
      const d = U.get(f.dependienteId); const x = farmaciasT.get(d?.farmaciaId);
      return { tipo: 'dependiente', id: f.dependienteId ?? null, nombre: d?.fullName ?? f.beneficiario, telefono: d?.phone ?? null, correo: d?.email ?? null, ubicacion: lugar(x),
        farmacia: x ? { id: x.id, nombre: x.nombre, telefono: x.telefono ?? null } : null,
        cuentaPropia: Boolean(cuentaComision(cuentas, d, 'dependiente')), cuentaFarmacia: Boolean(cuentaComision(cuentas, d, 'farmacia')) };
    };
    const items = filas.map((f) => {
      const c = cuentaDe(f);
      const dep = f.dependienteId ? U.get(f.dependienteId) : null; const med = f.medicoId ? M.get(f.medicoId) : null;
      return {
        id: f.id, beneficiarioClave: claveBeneficiario(f), tipo: f.tipo, tipoNombre: f.tipo === 'medico' ? NOM[f.modalidad] ?? 'Aporte' : f.tipo === 'farmacia' ? 'Reporte de farmacia' : 'Comisión de dependiente',
        beneficiario: f.beneficiario, detalle: f.detalle ?? (dep ? `Dependiente: ${dep.fullName}` : null), periodo: f.concepto,
        banco: c ? BANCOS_MEDICO[c.banco] ?? c.banco : null, tipoCuenta: c ? TIPOS_CUENTA[c.tipo] ?? c.tipo : null, numero: c?.numero ?? null, titular: c?.titular ?? null,
        identificacion: c?.identificacion ?? null, correo: c?.correo ?? med?.correo ?? null,
        ventas: f.ventas != null ? r2(f.ventas) : null, pct: f.pct != null ? Number(f.pct) : null,
        monto: r2(f.monto), isr: r2(f.isr ?? 0), neto: r2(f.neto), estado: estado === 'pagado' ? 'pagado' : f.listo ? 'por_pagar' : 'por_venir',
        cuando: estado === 'pagado' || f.listo ? null : f.enCurso ? 'Cuando se apruebe algún voucher' : f.desde ? `Desde el ${fc(f.desde)}` : 'Fecha por definir',
        ...fechasDe(f), perfil: perfilDe(f, c), referencia: f.referencia ?? null, conCuenta: Boolean(c),
        ...(f.tipo === 'dependiente' && estado !== 'pagado' ? { cierreId: f.cierreId ?? null, acumulado: Boolean(f.acumulado), dependienteId: f.dependienteId, cuentaPropia: f.cuentaPropia, cuentaFarmacia: f.cuentaFarmacia, farmacia: f.farmacia } : {}),
      };
    }).sort((a, b) => a.tipoNombre.localeCompare(b.tipoNombre, 'es') || a.beneficiario.localeCompare(b.beneficiario, 'es'));
    const suma = (xs, k) => r2(xs.reduce((s, x) => s + x[k], 0));
    const porTipo = [...new Set(items.map((x) => x.tipoNombre))].map((t) => { const xs = items.filter((x) => x.tipoNombre === t); return { tipo: t, cantidad: xs.length, monto: suma(xs, 'monto'), isr: suma(xs, 'isr'), neto: suma(xs, 'neto') }; });
    const porBanco = [...new Set(items.map((x) => x.banco ?? 'Sin cuenta'))].map((b) => { const xs = items.filter((x) => (x.banco ?? 'Sin cuenta') === b); return { banco: b, cantidad: xs.length, neto: suma(xs, 'neto') }; });
    await store.addAudit({ actorId: actor.id, action: 'finanzas_reporte_bancario', entity: 'reporte', entityId: `${estado}:${tipo}:${mes ?? 'todo'}`, after: { filas: items.length, neto: suma(items, 'neto') } });
    // Resumen del mismo filtro (tipo y mes), haya o no pagos: volumen aprobado, comisiones generadas, pagado y pendiente.
    const resumen = await resumenComisiones(actor, { tipo, mes });
    const excluidos = estado === 'pagado' ? [] : (await excl.leer()).items.map(({ por, ...x }) => x);
    return { estado, tipo, mes, items, resumen, excluidos, totales: { cantidad: items.length, monto: suma(items, 'monto'), isr: suma(items, 'isr'), neto: suma(items, 'neto'), sinCuenta: items.filter((x) => !x.conCuenta).length }, porTipo, porBanco };
  }

  /**
   * Volumen aprobado (lo que vendieron farmacias y dependientes), comisiones que eso genera, lo pagado y lo pendiente.
   * Las farmacias: reportes aprobados. Las dependientes: períodos cerrados. Mes = mes del pago (pagado) o de la aprobación/cierre.
   */
  async function resumenComisiones(actor, { tipo = 'todos', mes = null } = {}) {
    const ver = (t) => tipo === 'todos' || tipo === t;
    const enMes = (iso) => !mes || String(iso ?? '').slice(0, 7) === mes;
    const out = { volumen: 0, comisiones: 0, pagado: 0, pendiente: 0, medicosPagado: 0, medicosPendiente: 0, recetas: 0, porTipo: [] };
    const linea = (nombre) => { let x = out.porTipo.find((y) => y.tipo === nombre); if (!x) { x = { tipo: nombre, cantidad: 0, volumen: 0, comisiones: 0, pagado: 0, pendiente: 0 }; out.porTipo.push(x); } return x; };
    if (ver('farmacia')) {
      const pctAct = await reportes.pctComision();
      for (const r of await data.list('reportesFarmacia')) {
        if (r.estado !== 'aprobado' || !enMes(r.pagadoAt ?? r.decididoAt ?? r.createdAt)) continue;
        const k = comisionReporte(r, pctAct); const x = linea('Reportes de farmacia');
        const pagado = r.pagadoAt ? (r.montoPagado != null ? Number(r.montoPagado) : k.comision) : 0;
        x.cantidad += 1; x.volumen += k.ventas; x.comisiones += k.comision; x.pagado += pagado; x.pendiente += r.pagadoAt ? 0 : k.comision;
      }
    }
    if (ver('dependiente')) {
      for (const c of await data.list('cierres')) {
        if (!enMes(c.pagadoAt ?? c.createdAt ?? c.hasta)) continue;
        const x = linea('Vouchers de dependientes'); const com = Number(c.comision) || 0;
        x.cantidad += (c.voucherIds ?? []).length; x.volumen += Number(c.ventas) || 0; x.comisiones += com; x.pagado += c.pagadoAt ? com : 0; x.pendiente += c.pagadoAt ? 0 : com;
      }
      // Lo aprobado que todavía no entra en un período cerrado también se debe.
      for (const a of await comisionesAbiertas([])) {
        if (!enMes(a.fechaAprobacionIso)) continue;
        const x = linea('Vouchers de dependientes');
        x.cantidad += a.vouchers; x.volumen += a.ventas; x.comisiones += a.neto; x.pendiente += a.neto; x.enCurso = r2((x.enCurso ?? 0) + a.neto);
      }
    }
    if (['todos', 'anual', 'mensual', 'rango'].includes(tipo)) {
      const pend = (await porPagar(actor)).filter((f) => f.tipo === 'medico' && f.listo && (tipo === 'todos' || f.modalidad === tipo));
      const pag = (await pagos()).filter((f) => f.tipo === 'medico' && enMes(f.fecha) && (tipo === 'todos' || f.modalidad === tipo));
      if (pend.length || pag.length) {
        const x = linea('Aportes a médicos');
        x.cantidad = pend.length + pag.length; x.pagado = pag.reduce((t, f) => t + f.neto, 0); x.pendiente = pend.reduce((t, f) => t + f.neto, 0); x.comisiones = x.pagado + x.pendiente;
      }
    }
    for (const x of out.porTipo) { for (const k of ['volumen', 'comisiones', 'pagado', 'pendiente']) x[k] = r2(x[k]); }
    const com = out.porTipo.filter((x) => x.tipo !== 'Aportes a médicos');
    out.volumen = r2(com.reduce((t, x) => t + x.volumen, 0)); out.comisiones = r2(com.reduce((t, x) => t + x.comisiones, 0));
    out.pagado = r2(com.reduce((t, x) => t + x.pagado, 0)); out.pendiente = r2(com.reduce((t, x) => t + x.pendiente, 0));
    out.recetas = com.reduce((t, x) => t + x.cantidad, 0);
    const med = out.porTipo.find((x) => x.tipo === 'Aportes a médicos'); out.medicosPagado = med?.pagado ?? 0; out.medicosPendiente = med?.pendiente ?? 0;
    return out;
  }

  /** Trazabilidad: lo que hizo esta persona (o, para la administración y la gerencia, todo finanzas). */
  async function actividad(actor, { todos = false } = {}) {
    permitir(actor);
    const verTodos = todos && ['administrador', 'gerencia'].includes(actor.role);
    const [xs, us] = await Promise.all([store.listAudit({ actorId: verTodos ? null : actor.id, actions: verTodos ? ACCIONES_FINANZAS : null, limit: 400 }), store.listUsers()]);
    const U = new Map(us.map((u) => [u.id, u.fullName]));
    // A quién se refiere cada acción: el médico o la farmacia, por su nombre.
    const [parts, medicos, farmacias, reps, cuentas] = await Promise.all([data.list('aporteParticipaciones'), data.list('medicos'), data.list('farmacias'), data.list('reportesFarmacia'), data.list('cuentasBanco')]);
    const M = new Map(medicos.map((m) => [m.id, m.nombre])); const F = new Map(farmacias.map((f) => [f.id, f.nombre]));
    const P = new Map(parts.map((p) => [p.id, p.medicoId])); const R = new Map(reps.map((r) => [r.id, r.farmaciaId])); const C = new Map(cuentas.map((c) => [c.id, c]));
    const quien = (a) => {
      if (a.entity === 'aporte_participacion') return M.get(P.get(a.entityId)) ?? null;
      if (a.entity === 'medico') return M.get(a.entityId) ?? F.get(a.entityId) ?? null;
      if (a.entity === 'farmacia') return F.get(a.entityId) ?? null;
      if (a.entity === 'reporte_farmacia') return F.get(R.get(a.entityId)) ?? null;
      if (a.entity === 'cuenta_banco') { const c = C.get(a.entityId); return c?.medicoId ? M.get(c.medicoId) : c?.farmaciaId ? F.get(c.farmaciaId) : a.after?.farmaciaId ? F.get(a.after.farmaciaId) : null; }
      return null;
    };
    return xs.map((a) => ({ ...a, actor: U.get(a.actorId) ?? 'Sistema', sobre: quien(a) }));
  }

  /** Panel completo: totales, hoy, próximos, por pagar, pagos y actividad reciente. */
  async function panel(actor) {
    permitir(actor);
    const hoy = hoyRD(now()); const mes = hoy.slice(0, 7); const semana = sumarDias(hoy, 7);
    const [filas, hist, act] = await Promise.all([porPagar(actor), pagos(), actividad(actor)]);
    const listos = filas.filter((f) => f.listo);
    const proximos = filas.filter((f) => !f.listo && f.desde && f.desde <= semana);
    const futuros = filas.filter((f) => !f.listo);
    const delMes = hist.filter((x) => String(x.fecha).slice(0, 7) === mes);
    const hoyPagado = hist.filter((x) => String(x.fecha).slice(0, 10) === hoy);
    // Lo que toca hoy: pagar lo listo con cuenta, pedir la cuenta a quien no la tiene, y avisar lo que vence esta semana.
    const tareas = [
      ...listos.filter((f) => f.conCuenta).map((f) => ({ clase: 'pagar', prioridad: f.diasEsperando >= 7 ? 'alta' : 'normal', texto: `Pagar a ${f.beneficiario}`, monto: f.neto, fila: f })),
      ...listos.filter((f) => !f.conCuenta).map((f) => ({ clase: 'cuenta', prioridad: 'alta', texto: `Falta la cuenta de ${f.beneficiario}`, monto: f.neto, fila: f })),
    ];
    const suma = (xs, k = 'neto') => r2(xs.reduce((s, x) => s + Number(x[k] ?? 0), 0));
    return {
      hoy, mes,
      totales: {
        listo: suma(listos), listoCantidad: listos.length, listoMedicos: suma(listos.filter((f) => f.tipo === 'medico')), listoFarmacias: suma(listos.filter((f) => f.tipo === 'farmacia')), listoDependientes: suma(listos.filter((f) => f.tipo === 'dependiente')),
        proximos: suma(proximos), proximosCantidad: proximos.length, futuro: suma(futuros), futuroCantidad: futuros.length,
        pagadoMes: suma(delMes), pagadoMesCantidad: delMes.length, pagadoHoy: suma(hoyPagado), pagadoHoyCantidad: hoyPagado.length,
        sinCuenta: listos.filter((f) => !f.conCuenta).length,
        pagadoTotal: suma(hist), pagosCantidad: hist.length,
      },
      tareas, porPagar: filas, proximos, pagos: hist, actividad: act.slice(0, 12),
    };
  }

  /** Deja constancia cuando finanzas abre el número completo de una cuenta para pagar. */
  async function registrarVista(actor, { tipo, id } = {}) {
    permitir(actor);
    if (!['medico', 'farmacia', 'dependiente'].includes(tipo) || !id) return { ok: false };
    const c = (await cuentasTodas()).find((x) => (tipo === 'medico' ? x.medicoId === String(id) : tipo === 'dependiente' ? x.usuarioId === String(id) : x.farmaciaId === String(id)));
    await store.addAudit({ actorId: actor.id, action: 'finanzas_cuenta_vista', entity: tipo, entityId: String(id), after: { cuenta: c ? enmascarar(c.numero) : null } });
    return { ok: true };
  }

  /**
   * Paga de una vez lo que se marcó en el Reporte de pagos. Cada pago pasa por la misma función y las mismas
   * comprobaciones que el pago uno por uno (no se paga dos veces, se exige cuenta, se respeta la exclusión).
   * `items`: [{ id, neto }] tal como se vieron; si el monto cambió, ese pago no se hace y se avisa.
   * Lo que falla no detiene lo demás: la respuesta dice qué se pagó y qué no, y por qué.
   */
  async function pagarLote(actor, { items, referencia } = {}) {
    permitir(actor);
    if (!Array.isArray(items) || !items.length) throw new HttpError(422, 'Marca al menos un pago.');
    if (items.length > 500) throw new HttpError(422, 'Son demasiados pagos de una vez: máximo 500.');
    const ref = String(referencia ?? '').trim().slice(0, 120) || null;
    const filas = new Map((await porPagar(actor)).map((f) => [f.id, f]));
    const pagados = []; const errores = [];
    const vistos = new Set();
    for (const it of items) {
      const id = String(it?.id ?? '');
      if (!id || vistos.has(id)) continue;
      vistos.add(id);
      const f = filas.get(id);
      const no = (motivo) => errores.push({ id, beneficiario: f?.beneficiario ?? null, motivo });
      if (!f) { no('Ya no está por pagar: alguien lo pagó, lo excluyó o cambió.'); continue; }
      if (!f.listo) { no('Todavía no llega su fecha de pago.'); continue; }
      if (!f.conCuenta) { no('No tiene cuenta de banco.'); continue; }
      if (it.neto != null && Math.abs(Number(it.neto) - f.neto) > 0.004) { no(`El monto cambió a RD$ ${f.neto.toLocaleString('es-DO', { minimumFractionDigits: 2 })}. Vuelve a cargar el reporte.`); continue; }
      const destinatario = f.cuentaPropia ? 'dependiente' : 'farmacia';
      try {
        if (f.tipo === 'medico') await aportes.pagar(actor, f.participacionId, { clave: f.clave, referencia: ref });
        else if (f.tipo === 'farmacia') await reportes.pagar(actor, f.reporteId, { referencia: ref });
        else if (f.acumulado) await pagarAcumulado(actor, f.dependienteId, { referencia: ref, destinatario, monto: f.neto });
        else await pagarComision(actor, f.cierreId, { referencia: ref, destinatario });
        pagados.push({ id, beneficiario: f.beneficiario, tipo: f.tipo, neto: f.neto, ...(f.tipo === 'dependiente' ? { destinatario } : {}) });
      } catch (e) { if (!(e instanceof HttpError)) console.error('Pago en lote:', e.message); no(e instanceof HttpError ? e.message : 'No se pudo registrar este pago.'); }
    }
    const total = r2(pagados.reduce((a, x) => a + x.neto, 0));
    await store.addAudit({ actorId: actor.id, action: 'pagos_en_lote', entity: 'reporte', entityId: `lote:${hoyRD(now())}`, after: { pagados: pagados.length, total, errores: errores.length, referencia: ref } });
    return { pagados, errores, total };
  }

  async function excluirDelPago(actor, body) { permitir(actor); return excl.excluir(actor, body); }
  async function devolverAlPago(actor, clave) { permitir(actor); return excl.devolver(actor, clave); }
  /**
   * Lote de pagos de la semana de pago: lo que ya está listo para pagar, armado solo para que finanzas revise y pague.
   * No paga nada: solo resume. Lo usa el aviso automático del día 22 (y del 28 si sigue pendiente).
   */
  async function resumenLote() {
    const sistema = { id: null, role: 'finanzas', status: 'activo', fullName: 'FERSUAZ (automático)' };
    const listos = (await porPagar(sistema)).filter((f) => f.listo);
    const porTipo = { medico: 0, farmacia: 0, dependiente: 0 };
    for (const f of listos) porTipo[f.tipo === 'medico' ? 'medico' : f.tipo === 'farmacia' ? 'farmacia' : 'dependiente']++;
    return { n: listos.length, total: r2(listos.reduce((t, f) => t + (Number(f.neto ?? f.monto) || 0), 0)), porTipo, sinCuenta: listos.filter((f) => !f.conCuenta).length };
  }
  return { panel, porPagar, resumenLote, pagos, actividad, registrarVista, pagarComision, pagarAcumulado, reporte, excluirDelPago, devolverAlPago, pagarLote };
}
