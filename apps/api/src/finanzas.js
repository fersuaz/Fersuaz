// Panel de finanzas: todo lo que hay que pagar (aportes a médicos y reportes a farmacias), lo pendiente, el
// historial de pagos, lo que toca hacer hoy y la trazabilidad de lo que hace cada quien.
// Lee de los módulos de aportes y de reportes de farmacia: no calcula montos por su cuenta.
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { retencion } from './aportes-calculo.js';
import { hoyRD } from './periodos.js';
import { enmascarar } from './banco.js';

const VEN = ['finanzas', 'administrador', 'gerencia'];
/** Acciones que forman la trazabilidad de pagos. */
export const ACCIONES_FINANZAS = ['aporte_pagado', 'reporte_farmacia_pagado', 'cuenta_banco_medico_registrada', 'cuenta_banco_medico_actualizada',
  'cuenta_banco_farmacia_registrada', 'cuenta_banco_farmacia_actualizada', 'reporte_farmacia_aprobado', 'reporte_farmacia_rechazado', 'finanzas_cuenta_vista'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** 2026-11-01 → 1 nov 2026 */
const fc = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MESES[m - 1]} ${y}`; };
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const sumarDias = (iso, d) => new Date(Date.parse(`${iso}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);

export function createFinanzas({ data, store, aportes, reportes, now = () => new Date() }) {
  const permitir = (u) => { if (!(u?.status === STATUS.ACTIVO && VEN.includes(u.role))) throw new HttpError(403, 'Esta sección es de finanzas.'); };

  /** Todo lo que hay que pagar, en una sola lista: médicos (aportes) y farmacias (reportes aprobados). */
  async function porPagar(actor) {
    const hoy = hoyRD(now());
    const [{ items: parts }, reps, cuentas, medicos] = await Promise.all([aportes.listar(actor), reportes.listar(actor), data.list('cuentasBanco'), data.list('medicos')]);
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
        concepto: `Reporte del ${fc(r.desde)} al ${fc(r.hasta)}`, monto: r2(r.montoAprobado), isr: 0, neto: r2(r.montoAprobado), desde: String(r.decididoAt ?? r.createdAt).slice(0, 10), listo: true, conCuenta: conCuentaFar.has(r.farmaciaId), reporte: r });
    }
    // Lo más antiguo primero: es lo que lleva más tiempo esperando.
    filas.sort((a, b) => String(a.desde ?? '').localeCompare(String(b.desde ?? '')) || a.beneficiario.localeCompare(b.beneficiario, 'es'));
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
      concepto: `Reporte del ${fc(r.desde)} al ${fc(r.hasta)}`, monto: r2(r.montoAprobado), isr: 0, neto: r2(r.montoAprobado), referencia: r.pagoReferencia ?? null, pagadoPor: U.get(r.pagadoPor) ?? '', cuenta: r.pagoCuenta?.numero ?? null });
    return out.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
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
        listo: suma(listos), listoCantidad: listos.length, listoMedicos: suma(listos.filter((f) => f.tipo === 'medico')), listoFarmacias: suma(listos.filter((f) => f.tipo === 'farmacia')),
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
    if (!['medico', 'farmacia'].includes(tipo) || !id) return { ok: false };
    const c = (await data.list('cuentasBanco', tipo === 'medico' ? { medicoId: String(id) } : { farmaciaId: String(id) }))[0];
    await store.addAudit({ actorId: actor.id, action: 'finanzas_cuenta_vista', entity: tipo, entityId: String(id), after: { cuenta: c ? enmascarar(c.numero) : null } });
    return { ok: true };
  }

  return { panel, porPagar, pagos, actividad, registrarVista };
}
