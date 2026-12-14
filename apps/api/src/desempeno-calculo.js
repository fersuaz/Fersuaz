// Desempeño Comercial: cálculos (funciones puras, con pruebas).
// - Venta neta según la posición: vendedor = bruta − nota de crédito (todo lo vendido);
//   visitador y promotor = bruta − genérico − populares − suministro − nota de crédito (solo éticos; la del reporte).
// - Pendiente = meta − venta neta. Cumplimiento = venta neta ÷ meta × 100.
// - Variación = neta actual − neta anterior; % = variación ÷ neta anterior × 100 (N/A si la anterior es 0 o negativa).
// - Calificación (escala del reporte): A ≥ 100, B ≥ 90, C ≥ 80, D ≥ 60, I < 60.
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const MODOS = Object.freeze({ vendedor: 'Vendedor (todo lo vendido)', etica: 'Visitador y promotor (solo éticos)' });
/** Modo de medición de un representante según su posición. */
export const modoDe = (posicion) => (posicion === 'Vendedor' ? 'vendedor' : 'etica');
export const netaSegun = (linea, modo) => r2(modo === 'vendedor' ? linea.netaVendedor : linea.netaEtica);
export const deduccionesSegun = (l, modo) => r2(modo === 'vendedor' ? l.notaCredito : l.generico + l.populares + l.suministro + l.notaCredito);

export function calificacion(pct) {
  if (pct == null || !Number.isFinite(pct)) return null;
  return pct >= 100 ? 'A' : pct >= 90 ? 'B' : pct >= 80 ? 'C' : pct >= 60 ? 'D' : 'I';
}
export const CALIFICACIONES = Object.freeze({ A: 'Muy bueno', B: 'Bueno', C: 'Aprobado', D: 'Deficiente', I: 'Insuficiente' });

/** Indicadores de un mes contra su meta y contra el mes anterior. */
export function indicadores({ neta, meta, anterior = null }) {
  const n = r2(neta ?? 0); const m = meta == null ? null : r2(meta);
  const cumplimiento = m && m > 0 ? r2((n / m) * 100) : null;
  const variacion = anterior == null ? null : r2(n - anterior);
  const variacionPct = anterior == null || anterior <= 0 ? null : r2((variacion / anterior) * 100);
  return { neta: n, meta: m, pendiente: m == null ? null : r2(m - n), cumplimiento, calificacion: calificacion(cumplimiento), anterior: anterior == null ? null : r2(anterior), variacion, variacionPct,
    tendencia: variacion == null ? null : variacion > 0 ? 'sube' : variacion < 0 ? 'baja' : 'igual' };
}

/** Resumen del comparador: cuántos territorios subieron, bajaron o quedaron igual, y la variación total. */
export function resumenComparacion(filas) {
  const con = filas.filter((f) => f.variacion != null);
  const antes = r2(con.reduce((s, f) => s + f.anterior, 0)); const ahora = r2(con.reduce((s, f) => s + f.neta, 0));
  const variacion = r2(ahora - antes);
  return { suben: con.filter((f) => f.variacion > 0).length, bajan: con.filter((f) => f.variacion < 0).length, iguales: con.filter((f) => f.variacion === 0).length,
    anterior: antes, actual: ahora, variacion, variacionPct: antes > 0 ? r2((variacion / antes) * 100) : null };
}

/**
 * Reparte una meta general entre territorios en proporción a un peso (p. ej. el objetivo del archivo),
 * redondeado a centenas y cuadrando EXACTO con la meta general (resto mayor).
 */
export function repartir(general, pesos, paso = 100) {
  const total = pesos.reduce((s, p) => s + Math.max(0, Number(p) || 0), 0);
  if (!total || !(general > 0)) return pesos.map(() => 0);
  const unidades = Math.round(general / paso);
  const exactos = pesos.map((p) => (Math.max(0, Number(p) || 0) / total) * unidades);
  const base = exactos.map(Math.floor);
  let resto = unidades - base.reduce((s, x) => s + x, 0);
  const orden = exactos.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of orden) { if (resto <= 0) break; base[i]++; resto--; }
  const out = base.map((u) => u * paso);
  out[out.length - 1] = r2(out[out.length - 1] + (general - out.reduce((s, x) => s + x, 0))); // céntimos sobrantes
  return out;
}

export const mesAnterior = (p) => { const [y, m] = p.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

/** Campos de una línea del reporte que se acumulan en el mes (se restan para sacar un rango de días). */
export const CAMPOS_VENTA = Object.freeze(['ventaBruta', 'generico', 'populares', 'suministro', 'notaCredito', 'netaEtica', 'netaVendedor']);
/**
 * Venta de un rango de días de un mes a partir de los reportes diarios, que son acumulados del mes.
 * `cortes`: [{ dia: 'YYYY-MM-DD', porTerritorio: Map(territorioId → línea) }]. `desde`/`hasta`: días del mes (1–31).
 * Venta del rango = acumulado al último corte hasta el día `hasta` − acumulado al último corte antes del día `desde`.
 * Devuelve null si no hay corte hasta ese día. `desdeReal`/`hastaReal` dicen qué días cubre de verdad (según las cargas).
 */
export function ventaEnRango(cortes, desde, hasta) {
  const d = Math.max(1, Number(desde) || 1); const h = Math.max(d, Number(hasta) || 31);
  const diaDe = (c) => Number(String(c.dia).slice(8, 10));
  const orden = [...cortes].filter((c) => c?.dia).sort((a, b) => a.dia.localeCompare(b.dia));
  const fin = orden.filter((c) => diaDe(c) <= h).at(-1);
  if (!fin) return null;
  const ini = d > 1 ? orden.filter((c) => diaDe(c) <= d - 1).at(-1) ?? null : null;
  if (ini && ini.dia === fin.dia) return { desdeReal: diaDe(ini) + 1, hastaReal: diaDe(fin), exacto: false, sinVenta: true, porTerritorio: new Map() };
  const porTerritorio = new Map();
  for (const [id, l] of fin.porTerritorio) {
    const a = ini?.porTerritorio.get(id);
    porTerritorio.set(id, { ...l, ...Object.fromEntries(CAMPOS_VENTA.map((k) => [k, r2((Number(l[k]) || 0) - (Number(a?.[k]) || 0))])) });
  }
  const desdeReal = ini ? diaDe(ini) + 1 : 1;
  return { desdeReal, hastaReal: diaDe(fin), exacto: desdeReal === d && diaDe(fin) === h, porTerritorio };
}
