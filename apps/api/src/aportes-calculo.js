// Cálculo de los aportes a médicos. Funciones puras: no leen la base de datos ni la hora.
// Tres modalidades independientes, cada una con su propia configuración:
// - Anual: monto por categoría (fijo o por rangos de 2 a 7 tramos) por cada mes con actividad; se paga al
//   completar el ciclo (meta de meses) lo que el médico logró. Lo diferido se suma al pago del ciclo cuando el
//   medicamento alcanza sus meses mínimos; si no los alcanza, pasa al ciclo siguiente sin perderse.
// - Mensual: monto fijo del médico por cada mes elegible; si aún no cumple los meses mínimos, queda diferido
//   y se libera junto al primer mes que sí los cumpla.
// - Rango: recetas válidas del mes × valor por receta (con mínimo de recetas opcional).

export const TIPOS = ['anual', 'mensual', 'rango'];
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

export function mesSerial(m) { const [y, n] = String(m).split('-').map(Number); return y * 12 + n - 1; }
export function mesDeSerial(s) { return `${Math.floor(s / 12)}-${String((s % 12) + 1).padStart(2, '0')}`; }
export const sumarMeses = (m, d) => mesDeSerial(mesSerial(m) + d);
export const mesDeFecha = (f) => (f ? String(f).slice(0, 7) : null);

/** Porcentaje de cumplimiento de un medicamento en el mes: cajas recetadas contra las requeridas por su categoría. */
export function pctDeActividad(cajas, requeridas) {
  const c = Number(cajas) || 0; const req = Number(requeridas) || 0;
  if (c <= 0) return 0;
  return req > 0 ? Math.min(100, r2((c / req) * 100)) : 100;
}

/**
 * Monto de un medicamento según su categoría y su % de prescripción: el mismo % del monto máximo de la categoría
 * (25 % → 25 % del máximo; 80 % → 80 %; solo el 100 % paga todo). Debajo del % mínimo de la categoría no paga.
 * Vale igual para el aporte anual, el mensual y las metas de los representantes.
 */
export function montoCategoria(cat, pct) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const monto = Math.max(0, Number(cat?.monto) || 0);
  if (p <= 0 || p < (Number(cat?.pctMinimo) || 0)) return 0;
  return r2((monto * p) / 100);
}

const categoriaDe = (config, id) => (config?.categorias ?? []).find((c) => c.id === id) ?? null;

/**
 * Un mes del aporte anual. `actividad`: { medicamentoId: cajas } del médico en el mes.
 * `meses`: { medicamentoId: meses con actividad ya contados en el ciclo }. `ajustes`: { medicamentoId: pct } (revisión).
 */
export function evaluarMesAnual({ config, medicamentos = [], actividad = {}, meses = {}, ajustes = {} }) {
  const meds = medicamentos.map((m) => {
    const cat = categoriaDe(config, m.categoria);
    const cajas = Number(actividad[m.medicamentoId]) || 0;
    const pct = ajustes[m.medicamentoId] != null ? Math.max(0, Math.min(100, Number(ajustes[m.medicamentoId]))) : pctDeActividad(cajas, cat?.unidadesRequeridas);
    const monto = cat ? montoCategoria(cat, pct) : 0;
    const mesesCalificados = (meses[m.medicamentoId] ?? 0) + (pct > 0 ? 1 : 0);
    return { medicamentoId: m.medicamentoId, categoria: m.categoria, cajas, pct, monto, mesesCalificados, mesesMinimos: Number(m.mesesMinimos ?? cat?.mesesMinimos) || 1 };
  });
  const generado = r2(meds.reduce((s, m) => s + m.monto, 0));
  // Mes logrado: al menos un medicamento generó aporte (las categorías sin monto cuentan como apoyo, no como logro).
  return { meds, generado, logrado: generado > 0, pagable: 0, diferido: generado };
}

/**
 * Ciclo anual. `periodos`: meses cerrados del ciclo (resultado de evaluarMesAnual). `arrastre`: { medicamentoId:
 * { monto, meses, minimos } } pendiente de elegibilidad de ciclos anteriores. Completo cuando están cerrados los `meta` meses.
 *
 * Regla desde el 20/12/2026 (pedido de la gerencia): el aporte es UNA VEZ por medicamento en el ciclo y se calcula con el
 * PROMEDIO de su % de prescripción: se suman los % de cada mes y se divide entre los meses ya cerrados del ciclo; al
 * completarse, entre los meses del ciclo (`meta`: 12 o lo configurado para el médico). Ese promedio se paga del monto de
 * su categoría (montoCategoria: 12 meses al 100 % → 1,200 ÷ 12 = 100 % → RD$ 40,000 en C1; meses de 25, 30, 50, 80… dan
 * un promedio menor). Los meses sin receta suman 0 %. Es dinámico: el primer mes al 100 % ya vale RD$ 40,000 (lo que se
 * le debería si se pagara ese día) y sube o baja cada mes con el promedio. Se paga al completar el ciclo.
 * Los meses mínimos con receta siguen igual: si no los cumple, lo generado pasa al ciclo siguiente.
 * `categorias`: las de la configuración vigente (para el monto de cada categoría). Sin ellas se usa la regla anterior
 * (promedio de los montos de los meses con actividad), solo para compatibilidad.
 */
export function liquidarCicloAnual({ periodos = [], meta = 12, arrastre = {}, categorias = null }) {
  const porMed = new Map();
  const nuevo = () => ({ suma: 0, conMonto: 0, meses: 0, pctSuma: 0, minimos: 1, deArrastre: 0, categoria: null });
  for (const [id, a] of Object.entries(arrastre)) porMed.set(id, { ...nuevo(), meses: Number(a.meses) || 0, minimos: Number(a.minimos) || 1, deArrastre: Number(a.monto) || 0 });
  let logrados = 0;
  for (const p of periodos) {
    if (p.logrado) logrados++;
    for (const m of p.meds ?? []) {
      const x = porMed.get(m.medicamentoId) ?? nuevo();
      const monto = Number(m.monto) || 0;
      if (monto > 0) { x.suma += monto; x.conMonto += 1; x.meses += 1; }
      x.pctSuma += Math.max(0, Math.min(100, Number(m.pct) || 0));
      x.minimos = Math.max(1, Number(m.mesesMinimos) || x.minimos);
      if (m.categoria) x.categoria = m.categoria; // la del último mes
      porMed.set(m.medicamentoId, x);
    }
  }
  const metaN = Math.max(1, Number(meta) || 12);
  const completo = periodos.length >= metaN;
  const cats = Array.isArray(categorias) ? new Map(categorias.map((c) => [c.id, c])) : null;
  let pagable = 0; let generado = 0; const pendiente = {}; const detalle = [];
  const contados = completo ? metaN : Math.max(1, periodos.length); // en curso: los meses ya cerrados
  for (const [id, x] of porMed) {
    const promedio = x.pctSuma / contados; const pctPromedio = r2(promedio); // el monto usa el promedio sin redondear
    const delCiclo = cats ? montoCategoria(cats.get(x.categoria), promedio) : x.conMonto ? x.suma / x.conMonto : 0;
    const monto = r2(delCiclo + x.deArrastre);
    const cumple = x.meses >= x.minimos;
    generado += monto;
    if (cumple) pagable += monto;
    else if (monto > 0) pendiente[id] = { monto, meses: x.meses, minimos: x.minimos };
    detalle.push({ medicamentoId: id, monto, delCiclo: r2(delCiclo), meses: x.meses, minimos: x.minimos, pctSuma: r2(x.pctSuma), pctPromedio, mesesCiclo: metaN, mesesContados: contados, deArrastre: r2(x.deArrastre), cumple });
  }
  return { completo, meta: metaN, cerrados: periodos.length, logrados, fallidos: periodos.length - logrados, faltan: Math.max(0, metaN - periodos.length), generado: r2(generado), pagable: r2(pagable), pendienteElegibilidad: pendiente, detalle };
}

/**
 * Un mes del aporte mensual: el monto fijo del médico si tiene al menos un medicamento elegible con actividad.
 * Si ningún medicamento activo cumple aún sus meses mínimos, queda diferido; el primer mes que cumpla libera lo diferido.
 */
export function evaluarMesMensual({ config, montoMensual, medicamentos = [], actividad = {}, meses = {}, ajustes = {}, diferidoPrevio = 0 }) {
  const meds = medicamentos.map((m) => {
    const cat = categoriaDe(config, m.categoria);
    const cajas = Number(actividad[m.medicamentoId]) || 0;
    const pct = ajustes[m.medicamentoId] != null ? Math.max(0, Math.min(100, Number(ajustes[m.medicamentoId]))) : pctDeActividad(cajas, cat?.unidadesRequeridas);
    const elegible = Boolean(cat) && cat.elegible !== false && pct > 0 && pct >= (Number(cat.pctMinimo) || 0);
    const mesesCalificados = (meses[m.medicamentoId] ?? 0) + (elegible ? 1 : 0);
    return { medicamentoId: m.medicamentoId, categoria: m.categoria, cajas, pct, elegible, mesesCalificados, mesesMinimos: Number(m.mesesMinimos ?? cat?.mesesMinimos) || 1 };
  });
  const activos = meds.filter((m) => m.elegible);
  // Con montos por categoría: cada medicamento elegible paga su monto según el rango de su %; sin montos: el monto fijo del médico.
  const porCategoria = (config?.categorias ?? []).some((c) => Number(c.monto) > 0);
  for (const m of meds) m.monto = porCategoria && m.elegible ? montoCategoria(categoriaDe(config, m.categoria), m.pct) : 0;
  const generado = !activos.length ? 0 : porCategoria ? r2(meds.reduce((t, m) => t + m.monto, 0)) : r2(Math.max(0, Number(montoMensual) || 0));
  const cumple = activos.some((m) => m.mesesCalificados >= m.mesesMinimos);
  const pagable = generado > 0 && cumple ? r2(generado + (Number(diferidoPrevio) || 0)) : 0;
  const diferido = generado > 0 && !cumple ? generado : 0;
  return { meds, generado, logrado: generado > 0, cumpleMinimos: cumple, pagable, diferido, liberado: pagable > 0 ? r2(Number(diferidoPrevio) || 0) : 0 };
}

/** Un mes del aporte rango: recetas válidas (aprobadas, con medicamento elegible) × valor por receta. */
/** Rango de la tabla en que cae un número de recetas (o null), y el siguiente rango con cuántas recetas le faltan. */
export function rangoDe(tabla = [], n) {
  const t = [...tabla].sort((a, b) => a.min - b.min);
  const actual = t.find((r) => n >= r.min && (r.max == null || n <= r.max)) ?? null;
  const sig = t.find((r) => r.min > n) ?? null;
  return { rango: actual, siguiente: sig ? { ...sig, faltan: sig.min - n } : null };
}
/**
 * Aporte por rango (el "Aporte por Tabla" del portal anterior): cuenta las recetas aprobadas del médico en el mes
 * con algún medicamento elegible (todas si la lista está vacía) y paga el monto fijo del rango en que cae
 * (ej. de 100 a 200 recetas = RD$ 5,000). Configuraciones viejas con valor por receta siguen funcionando.
 */
export function evaluarMesRango({ config, recetas = [] }) {
  const elegibles = new Set(config?.medicamentos ?? []);
  const validas = recetas.filter((r) => (r.items ?? []).some((l) => !elegibles.size || elegibles.has(l.medicamentoId)));
  const n = validas.length;
  if (Array.isArray(config?.tabla)) {
    const { rango, siguiente } = rangoDe(config.tabla, n);
    const generado = rango ? r2(rango.monto) : 0;
    return { recetas: n, recetaIds: validas.map((r) => r.id), rango, siguiente, generado, logrado: generado > 0, pagable: generado, diferido: 0 };
  }
  const valor = Math.max(0, Number(config?.valorPorReceta) || 0); const min = Math.max(0, Number(config?.minRecetas) || 0);
  const generado = n >= min && n > 0 ? r2(n * valor) : 0;
  return { recetas: n, recetaIds: validas.map((r) => r.id), valorPorReceta: valor, minRecetas: min, generado, logrado: generado > 0, pagable: generado, diferido: 0 };
}

/** Los aportes mensual y por rango se pagan la 4.ª semana del mes siguiente: del día 22 al 28. */
export const SEMANA_PAGO = { desde: 22, hasta: 28 };
/**
 * Desde qué fecha se puede pagar un mes (mensual y rango). Regla general: la 4.ª semana del mes siguiente
 * (lo de noviembre se paga del 22 al 28 de diciembre). `diaPersonal` (1 a 28) es el día de un médico en particular.
 */
export function fechaPagoMes(mes, diaPersonal = null) {
  const d = diaPersonal ? Math.max(1, Math.min(28, Number(diaPersonal))) : SEMANA_PAGO.desde;
  return `${sumarMeses(mes, 1)}-${String(d).padStart(2, '0')}`;
}
/** Último día de la semana de pago de un mes (después de esa fecha, el pago está atrasado). */
export function fechaPagoHasta(mes, diaPersonal = null) {
  const d = diaPersonal ? Math.min(28, Math.max(1, Number(diaPersonal)) + 6) : SEMANA_PAGO.hasta;
  return `${sumarMeses(mes, 1)}-${String(d).padStart(2, '0')}`;
}

/** Retención de ISR por defecto en los aportes (como en el portal anterior); se puede cambiar en cada modalidad, también a 0. */
export const ISR_DEFECTO = 15;
/** ISR retenido y neto de un pago. `isrPct` lo configura la administración. */
export function retencion(monto, isrPct) {
  const m = r2(monto); const p = Math.max(0, Math.min(100, Number(isrPct) || 0));
  const isr = r2((m * p) / 100);
  return { monto: m, isr, neto: r2(m - isr) };
}

/** Ciclo (1, 2, …) al que pertenece un mes, contando desde el mes de inicio en bloques de `meta` meses. */
export function cicloDe(mes, inicio, meta) {
  const d = mesSerial(mes) - mesSerial(inicio);
  return d < 0 ? 0 : Math.floor(d / Math.max(1, meta)) + 1;
}

/**
 * Estado de la participación según fechas, meses y pagos. `manual` (suspendido o cerrado) manda.
 * `hayPorPagar`: algún monto listo para pagar; `hayPendiente`: diferido o pendiente de elegibilidad.
 */
export function estadoParticipacion({ manual, fechaAceptacion, fechaInicio, fechaActivacion, hoy, hayPorPagar, hayPendiente, ultimoPago }) {
  if (manual === 'suspendido') return 'suspendido';
  if (manual === 'cerrado') return 'cerrado';
  if (!fechaAceptacion) return 'pendiente_aceptacion';
  if (!fechaInicio) return 'aceptado';
  if (fechaInicio > hoy) return 'pendiente_inicio';
  if (hayPorPagar) return 'pendiente_pago';
  if (!fechaActivacion) return 'en_evaluacion';
  if (hayPendiente) return 'pendiente_cumplimiento';
  if (ultimoPago) return 'pagado';
  return 'activo';
}

/** Valida y normaliza la configuración de una modalidad. Devuelve { config, errores }. */
export function validarConfig(tipo, x = {}) {
  const e = {};
  const num = (v, k, { min = 0, max = 1e9, entero = false, requerido = false } = {}) => {
    if (v === '' || v == null) { if (requerido) e[k] = 'Requerido.'; return null; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max || (entero && !Number.isInteger(n))) { e[k] = `Debe ser un número${entero ? ' entero' : ''} entre ${min} y ${max}.`; return null; }
    return n;
  };
  const config = { isrPct: num(x.isrPct, 'isrPct', { max: 100 }) ?? ISR_DEFECTO };
  if (tipo === 'anual' || tipo === 'mensual') {
    const cats = Array.isArray(x.categorias) ? x.categorias : [];
    if (!cats.length) e.categorias = 'Agrega al menos una categoría.';
    if (cats.length > 7) e.categorias = 'Máximo 7 categorías (C1 a C7).';
    const ids = new Set();
    config.categorias = cats.map((c, i) => {
      const id = `C${i + 1}`; ids.add(id);
      const modo = c.modo === 'rangos' ? 'rangos' : 'fijo';
      return {
        id, etiqueta: String(c.etiqueta ?? '').trim().slice(0, 60) || id, modo, elegible: c.elegible !== false,
        monto: tipo === 'anual' ? num(c.monto, `categorias.${i}.monto`, { requerido: true }) ?? 0 : num(c.monto, `categorias.${i}.monto`),
        rangos: modo === 'rangos' ? num(c.rangos, `categorias.${i}.rangos`, { min: 2, max: 7, entero: true, requerido: true }) ?? 4 : null,
        unidadesRequeridas: num(c.unidadesRequeridas, `categorias.${i}.unidadesRequeridas`, { max: 100000 }),
        pctMinimo: num(c.pctMinimo, `categorias.${i}.pctMinimo`, { max: 100 }) ?? 0,
        mesesMinimos: num(c.mesesMinimos, `categorias.${i}.mesesMinimos`, { min: 1, max: 60, entero: true }) ?? 1,
      };
    });
  }
  if (tipo === 'anual') config.metaMeses = num(x.metaMeses, 'metaMeses', { min: 1, max: 60, entero: true, requerido: true }) ?? 12;
  // Día de pago fijo para todos: la 4.ª semana del mes siguiente (ya no se configura).
  if (tipo === 'mensual' || tipo === 'rango') config.diaPago = SEMANA_PAGO.desde;
  if (tipo === 'rango') {
    // Tabla de rangos: de N a M recetas válidas en el mes = monto fijo. El último puede no tener tope ("o más").
    const filas = Array.isArray(x.tabla) ? x.tabla : [];
    if (!filas.length) e.tabla = 'Agrega al menos un rango de recetas.';
    if (filas.length > 12) e.tabla = 'Máximo 12 rangos.';
    const tabla = filas.map((f, i) => ({ min: num(f.min, `tabla.${i}.min`, { min: 1, max: 100000, entero: true, requerido: true }), max: num(f.max, `tabla.${i}.max`, { min: 1, max: 100000, entero: true }), monto: num(f.monto, `tabla.${i}.monto`, { min: 0.01, max: 1e7, requerido: true }) }))
      .sort((a, b) => (a.min ?? 0) - (b.min ?? 0));
    tabla.forEach((r, i) => {
      if (r.min != null && r.max != null && r.max < r.min) e[`tabla.${i}.max`] = 'El tope debe ser mayor o igual que el inicio.';
      if (r.max == null && i < tabla.length - 1) e[`tabla.${i}.max`] = 'Solo el último rango puede quedar sin tope.';
      const prev = tabla[i - 1];
      if (prev && prev.max != null && r.min != null && r.min <= prev.max) e[`tabla.${i}.min`] = `Se cruza con el rango anterior (hasta ${prev.max}).`;
    });
    config.tabla = tabla;
    config.medicamentos = Array.isArray(x.medicamentos) ? [...new Set(x.medicamentos.map(String))] : [];
  }
  return { config, errores: e };
}

/**
 * Mapa de pagos del médico: lo ya pagado, lo que está por pagar y lo que viene, en orden de fecha.
 * Puro: recibe lo calculado y la fecha de hoy. Cada hito: { estado, clave, titulo, fecha, hasta, monto, nota }.
 * Estados: pagado, atrasado, listo, programado, evaluando (mes cerrado sin evaluar), en_curso (mes o ciclo actual)
 * y sin_pago (mes evaluado sin monto: no cumplió la meta). Montos de lo por pagar: neto (después de ISR).
 */
export function mapaPagos({ tipo, periodos = [], pagos = [], porPagar = [], hoy, diaPago = null, corteMes = null, fechaInicio = null, activa = true, cicloActual = null, ultimosPagados = 3 }) {
  const mesHoy = mesDeFecha(hoy);
  const hitos = [];
  // Fecha del pago en hora de Santo Domingo (UTC-4, sin horario de verano); la base puede entregar Date o texto.
  const diaRD = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? String(t).slice(0, 10) : new Date(d.getTime() - 4 * 3600e3).toISOString().slice(0, 10); };
  for (const x of [...pagos].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).slice(-ultimosPagados)) {
    hitos.push({ estado: 'pagado', clave: x.clave, titulo: x.detalle?.titulo ?? x.clave, fecha: diaRD(x.createdAt), hasta: null, monto: r2(x.neto ?? x.monto), nota: x.referencia ? `Ref. ${x.referencia}` : null });
  }
  const pagadas = new Set(pagos.map((x) => x.clave));
  for (const x of porPagar) {
    hitos.push({ estado: x.atrasado ? 'atrasado' : x.listo ? 'listo' : 'programado', clave: x.clave, titulo: x.titulo, fecha: x.desde, hasta: x.hasta ?? null, monto: retencion(x.monto, x.isrPct).neto, nota: null });
  }
  if (tipo !== 'anual') {
    const enLista = new Set([...pagadas, ...porPagar.map((x) => x.clave)]);
    const vistos = new Set(periodos.map((x) => x.mes));
    // Los dos últimos meses evaluados sin pago, para que el médico sepa por qué no cobró.
    for (const x of periodos.filter((y) => !(Number(y.pagable) > 0) && !enLista.has(y.mes) && !(corteMes && y.mes < corteMes)).slice(-2)) {
      hitos.push({ estado: 'sin_pago', clave: x.mes, titulo: x.mes, fecha: fechaPagoMes(x.mes, diaPago), hasta: null, monto: 0, nota: Number(x.diferido) > 0 ? 'Queda diferido hasta cumplir los meses mínimos' : 'No alcanzó la meta del mes' });
    }
    if (activa && mesHoy) {
      const inicio = mesDeFecha(fechaInicio);
      const anterior = sumarMeses(mesHoy, -1);
      const cuenta = (m) => (!inicio || m >= inicio) && !(corteMes && m < corteMes);
      if (cuenta(anterior) && !vistos.has(anterior) && !enLista.has(anterior)) hitos.push({ estado: 'evaluando', clave: anterior, titulo: anterior, fecha: fechaPagoMes(anterior, diaPago), hasta: fechaPagoHasta(anterior, diaPago), monto: null, nota: 'El mes ya cerró: se está evaluando' });
      if (cuenta(mesHoy) && !vistos.has(mesHoy)) hitos.push({ estado: 'en_curso', clave: mesHoy, titulo: mesHoy, fecha: fechaPagoMes(mesHoy, diaPago), hasta: fechaPagoHasta(mesHoy, diaPago), monto: null, nota: tipo === 'rango' ? 'Carga tus recetas: el monto depende de cuántas sean válidas' : 'Si cumples la meta del mes, se paga en esta fecha' });
    }
  } else if (activa && cicloActual?.hasta && cicloActual.faltan > 0) {
    hitos.push({ estado: 'en_curso', clave: `ciclo-${cicloActual.ciclo}`, titulo: `Ciclo ${cicloActual.ciclo}`, fecha: fechaPagoMes(cicloActual.hasta), hasta: fechaPagoHasta(cicloActual.hasta), monto: null, nota: `Faltan ${cicloActual.faltan} mes(es) para completar el ciclo` });
  }
  const orden = { pagado: 0, atrasado: 1, listo: 2, sin_pago: 3, programado: 4, evaluando: 5, en_curso: 6 };
  // Primero lo ya pagado (historia) y después lo que viene, cada parte por fecha.
  return hitos.sort((a, b) => (a.estado !== 'pagado') - (b.estado !== 'pagado') || String(a.fecha).localeCompare(String(b.fecha)) || orden[a.estado] - orden[b.estado]);
}
