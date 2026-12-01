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
/**
 * Clave de un médico para no repetirlo: las mismas palabras en cualquier orden, sin títulos ni conectores.
 * "Dra. Lisania Paulino García" y "PAULINO GARCIA LISANIA" son el mismo médico.
 */
const RELLENO_MED = new Set(['dr', 'dra', 'doctor', 'doctora', 'lic', 'licda', 'de', 'del', 'la', 'las', 'los', 'y']);
export function claveMedico(s) {
  return norm(s).split(' ').filter((w) => w && !RELLENO_MED.has(w)).sort().join(' ');
}
/**
 * Busca un médico por nombre: primero con las mismas palabras; si no, uno solo cuyo nombre contiene todas las
 * palabras del otro (al menos dos): "PEDRO ALCALA" y "Pedro Alcalá Martínez". Si hay dos o más posibles, no une.
 */
export function buscadorMedicos(lista, nombreDe = (x) => x.nombre, { primero = false } = {}) {
  const exactos = new Map(); const fichas = [];
  for (const x of lista) {
    const k = claveMedico(nombreDe(x)); if (!k) continue;
    // Mismo nombre dos veces: en la fuente es el mismo médico (se usa el primero); en el portal nuevo es dudoso.
    if (!exactos.has(k)) exactos.set(k, x); else if (!primero) exactos.set(k, null);
    fichas.push({ x, w: new Set(k.split(' ')) });
  }
  return (nombre) => {
    const k = claveMedico(nombre); if (!k) return { x: undefined };
    if (exactos.has(k)) return { x: exactos.get(k), como: 'exacto' };
    const w = k.split(' '); if (w.length < 2) return { x: undefined };
    const cands = fichas.filter((f) => {
      const [corto, largo] = w.length <= f.w.size ? [w, f.w] : [[...f.w], new Set(w)];
      return corto.length >= 2 && corto.every((t) => largo.has(t));
    });
    const unicos = [...new Set(cands.map((c) => c.x))];
    return unicos.length === 1 ? { x: unicos[0], como: 'parecido' } : { x: undefined, dudosos: unicos.length > 1 ? unicos : null };
  };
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

// Unidades y conectores que no ayudan a distinguir un medicamento de otro (la forma: tableta, jarabe… sí cuenta).
const RELLENO = new Set(['mg', 'ml', 'g', 'gr', 'mcg', 'ug', 'ui', 'iu', 'x', 'de', 'en', 'con', 'y', 'unidades', 'und', 'u', 'via']);
const fichas = (s) => norm(s).replace(/(\d)([a-z])/g, '$1 $2').split(' ').filter((t) => t && !RELLENO.has(t));
const contiene = (todo, parte) => parte.length > 0 && parte.every((t) => todo.includes(t));
/** Qué tan completo está un producto del catálogo: se prefiere el que tiene más datos. */
export function completitud(m) {
  let n = 0;
  for (const k of ['codigo', 'presentacion', 'descripcion', 'linea']) if (String(m[k] ?? '').trim()) n++;
  if (Number(m.precio) > 0) n++; if (Number(m.unidadesPorCaja) > 0) n++;
  if (m.ficha && Object.keys(m.ficha).length) n++; if (Array.isArray(m.imagenes) && m.imagenes.length) n++;
  if (m.activo !== false) n += 2; if (m.publicado) n++;
  return n;
}

/**
 * Empareja un nombre de medicamento viejo con el catálogo.
 * 1) lo que eligió la administración (mapeo), 2) nombre igual, 3) el nombre viejo está contenido en el del catálogo
 * (p. ej. "Acetafer 750" en "Acetafer 750 mg, tabletas"), 4) el nombre del catálogo está contenido en el viejo.
 * Siempre debe coincidir la primera palabra (la marca). Entre productos con el mismo nombre se toma el más completo;
 * si quedan productos distintos empatados, no se adivina: queda para elegirlo a mano.
 */
export function emparejadorMedicamentos(catalogo, mapeo = {}) {
  const porId = new Map(catalogo.map((m) => [String(m.id), m]));
  const items = catalogo.filter((m) => norm(m.nombre)).map((m) => {
    const completo = `${m.nombre ?? ''} ${m.presentacion ?? ''}`;
    return { m, nombre: norm(m.nombre), completo: norm(completo), base: fichas(m.nombre), todo: fichas(completo) };
  });
  const cache = new Map();
  const buscar = (nombreViejo) => {
    const k = norm(nombreViejo); if (!k) return null;
    if (cache.has(k)) return cache.get(k);
    let r = null;
    if (Object.hasOwn(mapeo, k)) { const m = porId.get(String(mapeo[k])); r = m ? { m, como: 'manual' } : { m: null, como: 'manual' }; }
    else {
      const v = fichas(nombreViejo);
      const puntos = (x) => {
        if (x.nombre === k || x.completo === k) return 3;
        if (!v.length || x.todo[0] !== v[0]) return 0;
        if (contiene(x.todo, v)) return 2;
        if (contiene(v, x.base)) return 1;
        return 0;
      };
      let mejor = 0; let cands = [];
      for (const x of items) { const p = puntos(x); if (p > mejor) { mejor = p; cands = [x]; } else if (p === mejor && p > 0) cands.push(x); }
      if (mejor > 0) {
        const distintos = new Set(cands.map((x) => x.completo));
        // Mismo producto: igual nombre y, a lo sumo, una sola presentación distinta (las demás vacías).
        const conPres = new Set(cands.filter((x) => norm(x.m.presentacion)).map((x) => x.completo));
        const mismo = distintos.size === 1 || (new Set(cands.map((x) => x.nombre)).size === 1 && conPres.size <= 1);
        if (mismo) {
          const elegido = [...cands].sort((a, b) => completitud(b.m) - completitud(a.m))[0];
          r = { m: elegido.m, como: cands.length > 1 ? 'repetido' : mejor === 3 ? 'exacto' : 'parecido' };
        } else r = { m: null, como: 'ambiguo', opciones: cands.slice(0, 6).map((x) => ({ id: x.m.id, nombre: x.m.presentacion ? `${x.m.nombre}, ${x.m.presentacion}` : x.m.nombre })) };
      }
    }
    cache.set(k, r); return r;
  };
  const f = (nombre) => buscar(nombre)?.m ?? null;
  f.buscar = buscar;
  return f;
}

/**
 * Configuración del aporte por rango a partir de la tabla de rangos de recetas del portal anterior
 * ("Aporte por Tabla"). El portal anterior pagaba la 4.ª semana del mes siguiente: se propone el día 22.
 */
export function configRangoVieja(recipeRanges) {
  const tabla = (recipeRanges ?? []).map((r) => ({ min: Math.round(num(r.min) ?? 0), max: r.max === null || r.max === '' || r.max === undefined ? null : Math.round(num(r.max) ?? 0), monto: num(r.amount) ?? 0 }))
    .filter((r) => r.min > 0 && r.monto > 0).sort((a, b) => a.min - b.min);
  return tabla.length ? { diaPago: 22, isrPct: 15, tabla, medicamentos: [] } : null;
}

/** Configuración anual propuesta a partir de la del portal anterior (categorías y meses mínimos), en el formato del portal nuevo. */
export function configAnualVieja(settings) {
  const cats = settings?.fz51ContributionCategories?.annual?.categories;
  if (!Array.isArray(cats) || !cats.length) return null;
  const mins = settings?.fz60CategoryMinMonths?.annual ?? {};
  const orden = [...cats].filter((c) => c && typeof c === 'object').sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? ''), 'es', { numeric: true })).slice(0, 7);
  return {
    metaMeses: 12, isrPct: null,
    categorias: orden.map((c) => ({ etiqueta: String(c.label ?? c.id ?? '').trim(), modo: c.mode === 'ranges' ? 'rangos' : 'fijo', monto: num(c.amount) ?? 0, rangos: c.mode === 'ranges' ? Math.min(7, Math.max(2, Math.round(num(c.rangeCount) ?? 4))) : null,
      mesesMinimos: Math.min(60, Math.max(1, Math.round(num(c.minMonths) ?? num(mins[String(c.id ?? '').toUpperCase()]) ?? 12))), elegible: true, pctMinimo: 0 })),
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
  const st = estado?.settings ?? {};
  const settings = { fz51ContributionCategories: st.fz51ContributionCategories ?? null, fz60CategoryMinMonths: st.fz60CategoryMinMonths ?? null };
  const recipeRanges = (Array.isArray(estado?.recipeRanges) ? estado.recipeRanges : []).filter((r) => r && typeof r === 'object').map((r) => ({ min: r.min, max: r.max, amount: r.amount }));
  // Listas base del portal anterior (en su código: ECONOMIC_PROFILES y TABLE_PROFILES): médicos de mensual y rango
  // que pueden no estar en doctorProfiles. Solo los campos del aporte.
  const fila = (r) => (r && typeof r === 'object' ? { nombre: r.nombre, tipoAporte: r.tipoAporte, especialidad: r.especialidad, centro: r.centro, zona: r.zona, estado: r.estado, fechaAceptacion: r.fechaAceptacion, fechaInicio: r.fechaInicio, fechaActivacion: r.fechaActivacion, montoPagar: r.montoPagar, medicamentos: Array.isArray(r.medicamentos) ? r.medicamentos.map(med).filter(Boolean) : [] } : null);
  const base = { economicos: (Array.isArray(estado?.base?.economicos) ? estado.base.economicos : []).map(fila).filter(Boolean), tabla: (Array.isArray(estado?.base?.tabla) ? estado.base.tabla : []).map(fila).filter(Boolean) };
  return { doctorProfiles: perfiles, maPayments: pagos, settings, recipeRanges, base };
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
      return { medicamentoId: c?.id ?? `hist:${norm(m.nombre)}`, medicamento: c?.nombre ?? String(m.nombre).trim(), medicamentoViejo: String(m.nombre).trim(), categoria: CATEGORIA.test(cat) ? cat : null,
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
 * Suma a los perfiles las filas base del portal anterior (mensual y rango) que no estén ya: como hacía su tablero,
 * la fila base define que el médico está en esa modalidad; si el perfil ya tiene esa modalidad, manda el perfil.
 */
export function fusionarBase(perfiles = [], base = {}) {
  const out = perfiles.map((p) => ({ ...p }));
  let agregados = 0; const unidos = [];
  const buscar = () => buscadorMedicos(out, undefined, { primero: true });
  for (const [lista, tipoViejo] of [[base.economicos ?? [], 'Aporte Económico'], [base.tabla ?? [], 'Aporte por Tabla']]) {
    for (const r of lista) {
      const k = claveMedico(r.nombre); if (!k) continue;
      const hallado = buscar()(r.nombre);
      const snap = { tipoAporte: tipoViejo, fechaAceptacion: r.fechaAceptacion, fechaInicio: r.fechaInicio, fechaActivacion: r.fechaActivacion, estado: r.estado,
        montoMensual: tipoViejo === 'Aporte Económico' ? r.montoPagar : undefined, medicamentos: r.medicamentos ?? [], monthlyRecords: {}, deBase: true };
      if (!hallado.x) {
        out.push({ nombre: r.nombre, especialidad: r.especialidad, centro: r.centro, zona: r.zona, estado: r.estado, tipoAporte: tipoViejo, aportesPorTipo: { [tipoViejo]: snap } });
        agregados++; continue;
      }
      const p = hallado.x;
      if (hallado.como === 'parecido' || norm(r.nombre) !== norm(p.nombre)) unidos.push({ nombre: r.nombre, con: p.nombre, donde: 'listas base' });
      const actuales = modalidades(p);
      if (actuales[tipoViejo] || Object.keys(actuales).some((t) => TIPOS_VIEJOS[t] === TIPOS_VIEJOS[tipoViejo])) continue;
      p.aportesPorTipo = { ...actuales, [tipoViejo]: snap }; agregados++;
      for (const c of ['especialidad', 'centro', 'zona']) if (!p[c] && r[c]) p[c] = r[c];
    }
  }
  return { perfiles: out, agregados, unidos };
}

/**
 * Plan de importación.
 * fuente: { doctorProfiles, maPayments } (ya recortado). medicos y medicamentos: los del portal nuevo.
 * hastaMes: mes en curso (YYYY-MM); se importan solo los meses anteriores.
 */
export function planImportacion({ fuente, medicos = [], medicamentos = [], hastaMes, mapeo = {} }) {
  const avisos = []; const emparejar = emparejadorMedicamentos(medicamentos, mapeo);
  const fb = fusionarBase(fuente.doctorProfiles ?? [], fuente.base ?? {});
  fuente = { ...fuente, doctorProfiles: fb.perfiles };
  const buscarExistente = buscadorMedicos(medicos);
  const unidos = [...fb.unidos];
  const items = []; const vistos = new Map(); const medsSinEmparejar = new Map(); const vistosMeds = new Map();
  const anotar = (n) => { const k = norm(n); if (k && !vistosMeds.has(k)) vistosMeds.set(k, String(n).trim()); };
  for (const perfil of fuente.doctorProfiles ?? []) {
    const nombre = String(perfil.nombre ?? '').trim(); const clave = claveMedico(nombre);
    if (!clave) { avisos.push('Un perfil del portal anterior no tiene nombre; no se importó.'); continue; }
    // Repetido en el portal anterior (mismo nombre con otro orden o con títulos): se une al primero.
    if (vistos.has(clave)) { unidos.push({ nombre, con: vistos.get(clave), donde: 'portal anterior' }); continue; }
    vistos.set(clave, nombre);
    const enNuevo = buscarExistente(nombre);
    if (enNuevo.x === null || enNuevo.dudosos) { avisos.push(`${nombre}: hay más de un médico parecido en el portal nuevo (${(enNuevo.dudosos ?? []).map((m) => m.nombre).join(', ') || 'mismo nombre'}); no se importó para no mezclar historiales.`); continue; }
    const existente = enNuevo.x;
    if (existente && (enNuevo.como === 'parecido' || norm(existente.nombre) !== norm(nombre))) unidos.push({ nombre, con: existente.nombre, donde: 'portal nuevo' });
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
        anotar(m.nombre); const c = emparejar(m.nombre); const cat = String(m.categoria ?? '').toUpperCase();
        if (!c) { const k = norm(m.nombre); medsSinEmparejar.set(k, { nombre: String(m.nombre).trim(), veces: (medsSinEmparejar.get(k)?.veces ?? 0) + 1 }); continue; }
        // Mensual: el portal anterior no guardaba la categoría del medicamento en esta modalidad; se pone C1 (elegible) para revisar.
        const catFinal = CATEGORIA.test(cat) ? cat : tipo === 'mensual' ? 'C1' : null;
        if (!catFinal) { avisos.push(`${nombre} (${tipo}): ${m.nombre} sin categoría válida; no se agregó a la participación.`); continue; }
        if (!CATEGORIA.test(cat)) avisos.push(`${nombre} (mensual): ${m.nombre} sin categoría en el portal anterior; se puso en C1. Revísala.`);
        if (meds.some((x) => x.medicamentoId === c.id)) continue;
        meds.push({ medicamentoId: c.id, medicamento: c.nombre, categoria: catFinal, ...(num(m.minMonths) > 0 ? { mesesMinimos: Math.round(num(m.minMonths)) } : {}) });
      }
      for (const p of periodos) for (const m of p.resultado.meds ?? []) anotar(m.medicamentoViejo ?? m.medicamento);
      for (const p of periodos) for (const m of p.resultado.meds ?? []) if (String(m.medicamentoId).startsWith('hist:')) { const k = m.medicamentoId.slice(5); if (!medsSinEmparejar.has(k)) medsSinEmparejar.set(k, { nombre: m.medicamento, veces: 0 }); }
      if (!fechaAceptacion) avisos.push(`${nombre} (${tipo}): sin fecha de aceptación en el portal anterior. Se importa el historial; ponle la fecha para que siga evaluándose.`);
      if (!snap.deBase && !periodos.length && !meds.length && !fechaAceptacion) continue;
      const meta = tipo === 'anual' ? Math.round(primero(snap.mesesCumplimientoMeta) ?? 0) || null : null;
      const montoMensual = tipo === 'mensual' ? primero(snap.montoMensual) : null;
      if (tipo === 'mensual' && !(montoMensual > 0)) avisos.push(`${nombre} (mensual): sin monto mensual en el portal anterior; ponlo antes del próximo cierre.`);
      aportes.push({ tipo, tipoOriginal: tipoViejo, fechaAceptacion, fechaInicio, fechaActivacion: fechaVieja(snap.fechaActivacion), metaMeses: meta && meta >= 1 && meta <= 60 ? meta : null, montoMensual: montoMensual > 0 ? r2(montoMensual) : null, medicamentos: meds, periodos });
    }
    items.push({ nombre, clave, medicoId: existente?.id ?? null, nuevo: !existente, especialidad: String(perfil.especialidad ?? '').trim() || null, centro: String(perfil.centro ?? '').trim() || null, zona: String(perfil.zona ?? '').trim() || null, aportes });
  }
  // Pagos registrados en el portal viejo
  const porClave = new Map(items.map((x) => [x.clave, x]));
  const unidoA = new Map(unidos.map((u) => [claveMedico(u.nombre), claveMedico(u.con)]));
  const pagos = [];
  for (const [i, x] of (fuente.maPayments ?? []).entries()) {
    const kp = claveMedico(x.doctorName); const it = porClave.get(kp) ?? porClave.get(unidoA.get(kp)); const monto = r2(num(x.amount) ?? 0);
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
    items, pagos, avisos, unidos, configAnual: configAnualVieja(fuente.settings), configRango: configRangoVieja(fuente.recipeRanges),
    medicamentosSinEmparejar: [...medsSinEmparejar.values()].map((x) => ({ ...x, clave: norm(x.nombre), opciones: emparejar.buscar(x.nombre)?.opciones ?? [] })).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    emparejados: [...vistosMeds.values()].map((nombre) => { const r = emparejar.buscar(nombre); return r?.m ? { viejo: nombre, clave: norm(nombre), medicamentoId: r.m.id, medicamento: r.m.presentacion ? `${r.m.nombre}, ${r.m.presentacion}` : r.m.nombre, como: r.como } : null; }).filter(Boolean).sort((a, b) => a.viejo.localeCompare(b.viejo)),
    resumen: {
      medicos: items.length, nuevos: items.filter((x) => x.nuevo).length, existentes: items.filter((x) => !x.nuevo).length,
      aportes: { anual: aps.filter((a) => a.tipo === 'anual').length, mensual: aps.filter((a) => a.tipo === 'mensual').length, rango: aps.filter((a) => a.tipo === 'rango').length },
      meses: aps.reduce((s, a) => s + a.periodos.length, 0), generado: r2(aps.reduce((s, a) => s + a.periodos.reduce((t, p) => t + p.generado, 0), 0)),
      pagos: pagos.length, pagado: r2(pagos.reduce((s, p) => s + p.monto, 0)), deBase: fb.agregados, unidos: unidos.length,
    },
  };
}
const RD = (n) => `RD$ ${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
