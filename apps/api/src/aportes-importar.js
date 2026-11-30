/**
 * Importación del historial de aportes del portal anterior (kpi.fersuaz.net).
 * Funciones puras: leen la copia del estado del portal viejo y arman un plan; no guardan nada.
 * Se toman los datos tal como quedaron (meses, montos y pagos); no se recalcula lo histórico.
 */
import { mesSerial, mesDeSerial } from './aportes-calculo.js';

export const TIPOS_VIEJOS = { 'Aporte ME': 'anual', 'Aporte Económico': 'mensual', 'Aporte Economico': 'mensual', 'Aporte por Tabla': 'rango' };
const CATEGORIA = /^C[1-7]$/;

export function norm(s) {
  return String(s ?? '').replace(/#/g, 'N').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const primero = (...xs) => { for (const x of xs) { const n = num(x); if (n !== null) return n; } return null; };

/** Fecha del portal viejo a YYYY-MM-DD: acepta 2026-03-15, 2026-03, 15/03/2026. "No disponible" o vacío → null. */
export function fechaVieja(v) {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
  if (m) return valida(+m[1], +m[2], m[3] ? +m[3] : 1);
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return valida(+m[3], +m[2], +m[1]);
  return null;
}
function valida(y, mo, d) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const f = new Date(Date.UTC(y, mo - 1, d));
  return f.getUTCMonth() === mo - 1 ? f.toISOString().slice(0, 10) : null;
}
const esMes = (k) => /^\d{4}-(0[1-9]|1[0-2])$/.test(k);
const activo = (m) => m && typeof m === 'object' && String(m.nombre ?? m.name ?? '').trim() !== '' && !m.esCompetencia && norm(m.estado ?? 'Activo') !== 'inactivo';

/** Las modalidades de un perfil: aportesPorTipo, o el propio perfil si solo tiene tipoAporte (como hacía el portal viejo). */
export function modalidades(perfil) {
  const snaps = perfil.aportesPorTipo && typeof perfil.aportesPorTipo === 'object' ? { ...perfil.aportesPorTipo } : {};
  const prim = String(perfil.tipoAporte ?? '');
  if (!Object.keys(snaps).length && TIPOS_VIEJOS[prim]) return { [prim]: perfil };
  if (snaps[prim] && typeof snaps[prim] === 'object') {
    const s = { ...snaps[prim] };
    for (const k of ['medicamentos', 'monthlyRecords', 'mesesCumplimientoMeta', 'fechaAceptacion', 'fechaInicio', 'fechaActivacion', 'montoMensual']) if (s[k] === undefined && perfil[k] !== undefined) s[k] = perfil[k];
    snaps[prim] = s;
  }
  return snaps;
}

/** Empareja un nombre de medicamento viejo con el catálogo: exacto, con presentación, o prefijo único. */
export function emparejadorMedicamentos(catalogo) {
  const exactos = new Map();
  // Un nombre repetido en el catálogo (dos o más productos) queda ambiguo (null) y no se empareja solo.
  const add = (k, m) => { if (!k) return; const prev = exactos.get(k); exactos.set(k, prev === undefined ? m : prev && prev.id === m.id ? prev : null); };
  for (const m of catalogo) { add(norm(m.nombre), m); if (m.presentacion) add(norm(`${m.nombre} ${m.presentacion}`), m); }
  return (nombre) => {
    const k = norm(nombre); if (!k) return null;
    const e = exactos.get(k); if (e) return e; if (e === null) return null;
    const cand = catalogo.filter((m) => { const n = norm(m.nombre); return n && (k.startsWith(`${n} `) || n.startsWith(`${k} `)); });
    return cand.length === 1 ? cand[0] : null;
  };
}

/** Extrae solo lo que importa del estado viejo (el navegador lo hace antes de subir; aquí se vuelve a filtrar). */
export function recortarFuente(estado) {
  const med = (m) => (m && typeof m === 'object' ? { nombre: m.nombre ?? m.name, categoria: m.categoria ?? m.category, estado: m.estado, esCompetencia: m.esCompetencia, prescriptionPct: m.prescriptionPct ?? m.porcentajePrescripciones, generatedAmount: m.generatedAmount, payableAmount: m.payableAmount, deferredBalance: m.deferredBalance, monthsQualified: m.monthsQualified, minMonths: m.minMonths ?? m.mesesMinimos } : null);
  const reg = (r) => (r && typeof r === 'object' ? { medicamentos: Array.isArray(r.medicamentos) ? r.medicamentos.map(med).filter(Boolean) : [], generatedTotal: r.generatedTotal, payableTotal: r.payableTotal, deferredTotal: r.deferredTotal, aporteBruto: r.aporteBruto, montoPagar: r.montoPagar, pagar: r.pagar, montoMensual: r.montoMensual, closeUp: r.closeUp, recetas: r.recetas, estado: r.estado, goalStatus: r.goalStatus } : null);
  const snap = (s) => (s && typeof s === 'object' ? { tipoAporte: s.tipoAporte, fechaAceptacion: s.fechaAceptacion, fechaInicio: s.fechaInicio, fechaActivacion: s.fechaActivacion, mesesCumplimientoMeta: s.mesesCumplimientoMeta, montoMensual: s.montoMensual, estado: s.estado,
    medicamentos: Array.isArray(s.medicamentos) ? s.medicamentos.map(med).filter(Boolean) : [], monthlyRecords: Object.fromEntries(Object.entries(s.monthlyRecords && typeof s.monthlyRecords === 'object' ? s.monthlyRecords : {}).filter(([k]) => esMes(k)).map(([k, r]) => [k, reg(r)])) } : null);
  const perfiles = (Array.isArray(estado?.doctorProfiles) ? estado.doctorProfiles : []).filter((p) => p && typeof p === 'object').map((p) => ({
    nombre: p.nombre, idMA: p.idMA, especialidad: p.especialidad, centro: p.centro, zona: p.zona, estado: p.estado,
    ...snap(p), tipoAporte: p.tipoAporte,
    aportesPorTipo: p.aportesPorTipo && typeof p.aportesPorTipo === 'object' ? Object.fromEntries(Object.entries(p.aportesPorTipo).map(([t, s]) => [t, snap(s)])) : undefined,
  }));
  const pagos = (Array.isArray(estado?.maPayments) ? estado.maPayments : []).filter((x) => x && typeof x === 'object').map((x) => ({ id: x.id, doctorName: x.doctorName, type: x.type, period: x.period, amount: x.amount, processedAt: x.processedAt }));
  return { doctorProfiles: perfiles, maPayments: pagos };
}

/** Meses de un aporte, del primero (inicio o aceptación) al último registrado, antes del mes en curso. Los huecos quedan en cero. */
function periodosDe(tipo, snap, base, hastaMes, emparejar, avisos, nombre) {
  const recs = snap.monthlyRecords && typeof snap.monthlyRecords === 'object' ? snap.monthlyRecords : {};
  const claves = Object.keys(recs).filter(esMes).sort();
  const futuros = claves.filter((k) => k >= hastaMes);
  if (futuros.length) avisos.push(`${nombre} (${tipo}): ${futuros.length} mes(es) en curso o futuros no se importan (${futuros.join(', ')}); se cierran en el portal nuevo.`);
  const pasados = claves.filter((k) => k < hastaMes);
  if (!pasados.length) return [];
  const ini = base && base < pasados[0] ? base : pasados[0];
  const out = [];
  for (let s = mesSerial(ini); s <= mesSerial(pasados.at(-1)); s++) {
    const mes = mesDeSerial(s); const r = recs[mes];
    if (!r) { out.push({ mes, generado: 0, pagable: 0, diferido: 0, logrado: false, resultado: { historico: true, sinRegistro: true, meds: [], recetas: 0 } }); continue; }
    const meds = (r.medicamentos ?? []).filter(activo).map((m) => {
      const cat = String(m.categoria ?? '').toUpperCase(); const c = emparejar(m.nombre);
      const economico = ['C1', 'C2', 'C3'].includes(cat) || (CATEGORIA.test(cat) && num(m.generatedAmount) > 0);
      return { medicamentoId: c?.id ?? `hist:${norm(m.nombre)}`, medicamento: c?.nombre ?? String(m.nombre).trim(), categoria: CATEGORIA.test(cat) ? cat : null,
        pct: economico ? Math.max(0, Math.min(100, primero(m.prescriptionPct) ?? 100)) : 0, cajas: null, monto: r2(primero(m.generatedAmount) ?? 0),
        mesesCalificados: primero(m.monthsQualified), mesesMinimos: primero(m.minMonths), elegible: true, historico: true };
    });
    if (tipo === 'anual') {
      const generado = r2(primero(r.generatedTotal, r.aporteBruto) ?? meds.reduce((x, m) => x + m.monto, 0));
      const logrado = r.goalStatus ? norm(r.goalStatus) === 'logrado' : meds.some((m) => m.pct > 0);
      out.push({ mes, generado, pagable: 0, diferido: generado, logrado, resultado: { historico: true, meds, generado, logrado, estadoOriginal: r.estado ?? null } });
    } else if (tipo === 'mensual') {
      const generado = r2(primero(r.montoMensual, r.aporteBruto, r.generatedTotal, r.montoPagar) ?? 0);
      const pagable = r2(primero(r.payableTotal, r.montoPagar, r.pagar) ?? generado);
      const diferido = r2(primero(r.deferredTotal) ?? Math.max(0, generado - pagable));
      out.push({ mes, generado, pagable, diferido, logrado: (num(r.closeUp) ?? 0) > 0 || generado > 0, resultado: { historico: true, meds, generado, pagable, diferido, cumple: pagable > 0, estadoOriginal: r.estado ?? null } });
    } else {
      const recetas = Math.max(0, Math.round(num(r.recetas) ?? 0)); const generado = r2(primero(r.montoPagar, r.pagar, r.generatedTotal) ?? 0);
      out.push({ mes, generado, pagable: generado, diferido: 0, logrado: recetas > 0, resultado: { historico: true, recetas, generado, pagable: generado, recetaIds: [], estadoOriginal: r.estado ?? null } });
    }
  }
  return out;
}

/**
 * Plan de importación.
 * fuente: { doctorProfiles, maPayments } (ya recortado). medicos y medicamentos: los del portal nuevo.
 * hastaMes: mes en curso (YYYY-MM); se importan solo los meses anteriores.
 */
export function planImportacion({ fuente, medicos = [], medicamentos = [], hastaMes }) {
  const avisos = []; const emparejar = emparejadorMedicamentos(medicamentos);
  const porNombre = new Map();
  for (const m of medicos) { const k = norm(m.nombre); if (!k) continue; porNombre.set(k, porNombre.has(k) ? null : m); }
  const items = []; const vistos = new Set(); const medsSinEmparejar = new Map();
  for (const perfil of fuente.doctorProfiles ?? []) {
    const nombre = String(perfil.nombre ?? '').trim(); const clave = norm(nombre);
    if (!clave) { avisos.push('Un perfil del portal anterior no tiene nombre; no se importó.'); continue; }
    if (vistos.has(clave)) { avisos.push(`${nombre}: aparece dos veces en el portal anterior; se importó la primera.`); continue; }
    vistos.add(clave);
    const existente = porNombre.get(clave);
    if (existente === null) { avisos.push(`${nombre}: hay más de un médico con ese nombre en el portal nuevo; no se importó para no mezclar historiales.`); continue; }
    const aportes = [];
    for (const [tipoViejo, snap] of Object.entries(modalidades(perfil))) {
      const tipo = TIPOS_VIEJOS[tipoViejo];
      if (!tipo) { avisos.push(`${nombre}: modalidad "${tipoViejo}" no reconocida; no se importó.`); continue; }
      if (!snap || typeof snap !== 'object') continue;
      const fechaAceptacion = fechaVieja(snap.fechaAceptacion);
      const fechaInicio = fechaVieja(snap.fechaInicio) ?? fechaAceptacion;
      const base = (fechaInicio ?? '').slice(0, 7) || null;
      const periodos = periodosDe(tipo, snap, base, hastaMes, emparejar, avisos, nombre);
      const actuales = (snap.medicamentos ?? []).filter(activo);
      const meds = [];
      for (const m of actuales) {
        const c = emparejar(m.nombre); const cat = String(m.categoria ?? '').toUpperCase();
        if (!c) { const k = norm(m.nombre); medsSinEmparejar.set(k, { nombre: String(m.nombre).trim(), veces: (medsSinEmparejar.get(k)?.veces ?? 0) + 1 }); continue; }
        if (!CATEGORIA.test(cat)) { avisos.push(`${nombre} (${tipo}): ${m.nombre} sin categoría válida; no se agregó a la participación.`); continue; }
        if (meds.some((x) => x.medicamentoId === c.id)) continue;
        meds.push({ medicamentoId: c.id, medicamento: c.nombre, categoria: cat, ...(num(m.minMonths) > 0 ? { mesesMinimos: Math.round(num(m.minMonths)) } : {}) });
      }
      for (const p of periodos) for (const m of p.resultado.meds ?? []) if (String(m.medicamentoId).startsWith('hist:')) { const k = m.medicamentoId.slice(5); if (!medsSinEmparejar.has(k)) medsSinEmparejar.set(k, { nombre: m.medicamento, veces: 0 }); }
      if (!fechaAceptacion) avisos.push(`${nombre} (${tipo}): sin fecha de aceptación en el portal anterior. Se importa el historial; ponle la fecha para que siga evaluándose.`);
      if (!periodos.length && !meds.length && !fechaAceptacion) continue;
      const meta = tipo === 'anual' ? Math.round(primero(snap.mesesCumplimientoMeta) ?? 0) || null : null;
      const montoMensual = tipo === 'mensual' ? primero(snap.montoMensual) : null;
      if (tipo === 'mensual' && !(montoMensual > 0)) avisos.push(`${nombre} (mensual): sin monto mensual en el portal anterior; ponlo antes del próximo cierre.`);
      aportes.push({ tipo, tipoOriginal: tipoViejo, fechaAceptacion, fechaInicio, fechaActivacion: fechaVieja(snap.fechaActivacion), metaMeses: meta && meta >= 1 && meta <= 60 ? meta : null, montoMensual: montoMensual > 0 ? r2(montoMensual) : null, medicamentos: meds, periodos });
    }
    items.push({ nombre, clave, medicoId: existente?.id ?? null, nuevo: !existente, especialidad: String(perfil.especialidad ?? '').trim() || null, centro: String(perfil.centro ?? '').trim() || null, zona: String(perfil.zona ?? '').trim() || null, aportes });
  }
  // Pagos registrados en el portal viejo
  const porClave = new Map(items.map((x) => [x.clave, x]));
  const pagos = [];
  for (const [i, x] of (fuente.maPayments ?? []).entries()) {
    const it = porClave.get(norm(x.doctorName)); const monto = r2(num(x.amount) ?? 0);
    if (!it) { avisos.push(`Pago del portal anterior a "${x.doctorName ?? 'sin nombre'}" (${RD(monto)}): no se encontró el médico; no se importó.`); continue; }
    if (!(monto > 0)) continue;
    let tipo = TIPOS_VIEJOS[String(x.type ?? '')] ?? null;
    if (!tipo && it.aportes.length === 1) tipo = it.aportes[0].tipo;
    const ap = it.aportes.find((a) => a.tipo === tipo);
    if (!ap) { avisos.push(`Pago a ${it.nombre} (${RD(monto)}, ${x.type ?? 'sin modalidad'}): no corresponde a una modalidad importada; no se importó.`); continue; }
    const fecha = fechaVieja(x.period); const mes = esMes(String(x.period ?? '')) ? String(x.period) : fecha ? fecha.slice(0, 7) : null;
    pagos.push({ clave: it.clave, tipo, mes, monto, idOriginal: String(x.id ?? i), procesado: x.processedAt ?? null, periodoOriginal: x.period ?? null });
  }
  const aps = items.flatMap((x) => x.aportes);
  return {
    items, pagos, avisos, medicamentosSinEmparejar: [...medsSinEmparejar.values()].sort((a, b) => a.nombre.localeCompare(b.nombre)),
    resumen: {
      medicos: items.length, nuevos: items.filter((x) => x.nuevo).length, existentes: items.filter((x) => !x.nuevo).length,
      aportes: { anual: aps.filter((a) => a.tipo === 'anual').length, mensual: aps.filter((a) => a.tipo === 'mensual').length, rango: aps.filter((a) => a.tipo === 'rango').length },
      meses: aps.reduce((s, a) => s + a.periodos.length, 0), generado: r2(aps.reduce((s, a) => s + a.periodos.reduce((t, p) => t + p.generado, 0), 0)),
      pagos: pagos.length, pagado: r2(pagos.reduce((s, p) => s + p.monto, 0)),
    },
  };
}
const RD = (n) => `RD$ ${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
