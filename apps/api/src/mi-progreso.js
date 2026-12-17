// Avance sin dinero para la dependiente y el médico (prototipo aprobado el 9 dic. 2026).
// La dependiente ve sus vouchers y su suma aprobada, nunca la comisión. El médico ve sus meses cumplidos y
// los medicamentos con los que apoya, nunca montos. La gestión sigue viendo todo en sus pantallas.
//
// Estados del mes: pendiente (no cargó nada) → en_revision (hay algo por revisar) → aprobado (todo revisado)
// → completado (se pagó lo que le tocaba, según su comisión o su aporte). "Declinado" es por voucher o receta.
import { AuthError as HttpError } from './auth.js';

const r2 = (n) => Math.round(n * 100) / 100;
const mesDe = (f) => String(f ?? '').slice(0, 7);

/** Estado de un mes a partir de lo cargado. Puro y probado. */
export function estadoMes({ cargados = 0, enRevision = 0, completado = false } = {}) {
  if (completado) return 'completado';
  if (!cargados) return 'pendiente';
  if (enRevision) return 'en_revision';
  return 'aprobado';
}

export function createMiProgreso({ data, users, hoy }) {
  const mesActual = () => hoy().slice(0, 7);

  /** Dependiente: sus meses con vouchers, la suma aprobada y si ya se completó (comisión pagada). */
  async function dependiente(actor) {
    const vs = (await data.list('vouchers', { dependienteId: actor.id })).filter((v) => v.estado !== 'anulado');
    const pagados = new Set();
    for (const c of await data.list('cierres', { dependienteId: actor.id })) if (c.pagadoAt) for (const id of c.voucherIds ?? []) pagados.add(id);
    const porMes = new Map();
    for (const v of vs) { const m = mesDe(v.fecha); porMes.set(m, [...(porMes.get(m) ?? []), v]); }
    const actual = mesActual();
    if (!porMes.has(actual)) porMes.set(actual, []);
    const meses = [...porMes.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([mes, xs]) => {
      const aprobados = xs.filter((v) => v.estado === 'aprobado');
      const enRevision = xs.filter((v) => v.estado === 'pendiente').length;
      const completado = aprobados.length > 0 && !enRevision && aprobados.every((v) => pagados.has(v.id));
      const unidades = new Map();
      for (const v of aprobados) for (const it of v.items ?? []) unidades.set(it.medicamento, (unidades.get(it.medicamento) ?? 0) + (Number(it.cantidad) || 0));
      return {
        mes, estado: estadoMes({ cargados: xs.length, enRevision, completado }),
        cargados: xs.length, aprobados: aprobados.length, enRevision, declinados: xs.filter((v) => v.estado === 'rechazado').length,
        totalAprobado: r2(aprobados.reduce((s, v) => s + (Number(v.total) || 0), 0)),
        medicamentos: [...unidades.entries()].map(([nombre, unidades]) => ({ nombre, unidades })).sort((a, b) => b.unidades - a.unidades).slice(0, 5),
      };
    });
    return { tipo: 'dependiente', meses };
  }

  /** Médico: meses del año (completado, no cumplido, aprobado, en curso) y medicamentos que apoya. Sin montos. */
  async function medico(actor) {
    const ficha = (await data.list('medicos')).find((m) => m.usuarioId === actor.id && m.estado !== 'inactivo' && !m.fusionadoCon) ?? null;
    if (!ficha) return { tipo: 'medico', ficha: null, aportes: [], meses: [], mesActual: null, medicamentos: [] };
    const ps = (await data.list('aporteParticipaciones', { medicoId: ficha.id }));
    const cerrados = new Map(); const pagados = new Set();
    for (const p of ps) {
      for (const x of await data.list('aportePeriodos', { participacionId: p.id })) cerrados.set(x.mes, { logrado: x.logrado !== false, tipo: p.tipo });
      for (const pg of await data.list('aportePagos', { participacionId: p.id })) for (const m of pg.meses ?? []) pagados.add(String(m).slice(0, 7));
    }
    const actual = mesActual(); const anio = actual.slice(0, 4);
    const inicio = ps.map((p) => mesDe(p.fechaInicio ?? p.fechaAceptacion)).filter(Boolean).sort()[0] ?? null;
    const meses = Array.from({ length: 12 }, (_, i) => `${anio}-${String(i + 1).padStart(2, '0')}`).map((mes) => {
      let estado;
      if (mes > actual) estado = 'futuro';
      else if (pagados.has(mes)) estado = 'completado';
      else if (cerrados.has(mes)) estado = cerrados.get(mes).logrado ? 'aprobado' : 'no_cumplido';
      else if (mes === actual) estado = 'en_curso';
      else estado = inicio && mes >= inicio ? 'sin_cerrar' : 'fuera';
      return { mes, estado };
    });
    const recetas = (await data.list('recetas', { medicoId: ficha.id })).filter((r) => r.medicoId === ficha.id && (r.estado ?? 'aprobada') !== 'anulada');
    const delMes = recetas.filter((r) => mesDe(r.fecha) === actual);
    const enRevision = delMes.filter((r) => r.estado === 'pendiente').length;
    // Medicamentos que apoya: recetas aprobadas del último mes con recetas aprobadas (este mes o el anterior más cercano).
    const aprobadas = recetas.filter((r) => (r.estado ?? 'aprobada') === 'aprobada');
    const ultimoMes = aprobadas.map((r) => mesDe(r.fecha)).sort().at(-1) ?? null;
    const cuenta = new Map();
    for (const r of aprobadas.filter((x) => mesDe(x.fecha) === ultimoMes)) for (const it of new Map((r.items ?? []).map((i) => [i.medicamento, i])).values()) cuenta.set(it.medicamento, (cuenta.get(it.medicamento) ?? 0) + 1);
    return {
      tipo: 'medico',
      ficha: { nombre: ficha.nombre, especialidad: ficha.especialidad ?? null },
      aportes: ps.filter((p) => p.estadoManual !== 'cerrado').map((p) => ({ tipo: p.tipo, metaMeses: p.tipo === 'anual' ? p.metaMeses ?? null : null })),
      meses, completados: meses.filter((m) => m.estado === 'completado').length, evaluados: meses.filter((m) => ['completado', 'aprobado', 'no_cumplido'].includes(m.estado)).length,
      mesActual: { mes: actual, estado: estadoMes({ cargados: delMes.length, enRevision, completado: pagados.has(actual) }), recetas: delMes.length, enRevision, aprobadas: delMes.filter((r) => (r.estado ?? 'aprobada') === 'aprobada').length, declinadas: delMes.filter((r) => r.estado === 'rechazada').length },
      medicamentosMes: ultimoMes, medicamentos: [...cuenta.entries()].map(([nombre, recetas]) => ({ nombre, recetas })).sort((a, b) => b.recetas - a.recetas),
    };
  }

  async function ver(actor) {
    if (actor?.status !== 'activo') throw new HttpError(403, 'Tu cuenta no está activa.');
    if (actor.role === 'dependiente') return dependiente(actor);
    if (actor.role === 'medico') return medico(actor);
    throw new HttpError(403, 'Esta vista es para dependientes y médicos.');
  }
  return { ver, dependiente, medico };
}

/** Lo que el médico ve de sus aportes: modalidad, estado y metas, sin montos. */
export function aporteSinMontos(p) {
  return {
    id: p.id, tipo: p.tipo, estado: p.estado, fechaAceptacion: p.fechaAceptacion ?? null, fechaInicio: p.fechaInicio ?? null,
    medico: p.medico, especialidad: p.especialidad ?? null, ultimoMes: p.ultimoMes ?? null,
    medicamentos: (p.medicamentos ?? []).map((m) => ({ medicamentoId: m.medicamentoId, medicamento: m.medicamento })),
    cicloActual: p.cicloActual ? { ciclo: p.cicloActual.ciclo, meta: p.cicloActual.meta, logrados: p.cicloActual.logrados, fallidos: p.cicloActual.fallidos, faltan: p.cicloActual.faltan, desde: p.cicloActual.desde, hasta: p.cicloActual.hasta } : null,
    solicitudCambio: p.solicitudCambio ?? null,
  };
}
