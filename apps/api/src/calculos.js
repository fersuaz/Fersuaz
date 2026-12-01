// Cálculos de viáticos. Montos en RD$, redondeo a 2 decimales (centavos).
// Ningún valor predeterminado real: todo llega como parámetro.

export class CalculoError extends Error {}

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

function requireNumber(name, v, { min = 0, allowZero = true } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new CalculoError(`${name} debe ser un número.`);
  if (v < min || (!allowZero && v === 0)) throw new CalculoError(`${name} no es válido.`);
  return v;
}

/** Combustible para vehículos de combustión (km/galón). No aplica a eléctricos. */
export function calcularCombustible({ kilometros, rendimientoKmGalon, precioGalon }) {
  requireNumber('Kilómetros', kilometros);
  requireNumber('Rendimiento', rendimientoKmGalon, { allowZero: false });
  requireNumber('Precio por galón', precioGalon);
  const galones = kilometros / rendimientoKmGalon;
  return { galones: round2(galones), costo: round2(galones * precioGalon) };
}

export function calcularAlimentacion({ tarifaDiaria, diasElegibles }) {
  requireNumber('Tarifa diaria', tarifaDiaria);
  if (!Number.isInteger(diasElegibles) || diasElegibles < 0) throw new CalculoError('Días elegibles no es válido.');
  return round2(tarifaDiaria * diasElegibles);
}

/** Noches reales entre entrada y salida (fechas ISO YYYY-MM-DD). */
export function calcularNoches(entrada, salida) {
  const a = Date.parse(`${entrada}T00:00:00Z`); const b = Date.parse(`${salida}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) throw new CalculoError('Fecha inválida.');
  if (b <= a) throw new CalculoError('La salida debe ser posterior a la entrada.');
  return Math.round((b - a) / 86_400_000);
}

export function calcularHospedaje({ noches, tarifaNoche, cargos = 0 }) {
  if (!Number.isInteger(noches) || noches < 0) throw new CalculoError('Noches no es válido.');
  requireNumber('Tarifa por noche', tarifaNoche);
  requireNumber('Cargos', cargos);
  return round2(noches * tarifaNoche + cargos);
}

/**
 * Tope mensual de combustible o transporte. Lo calculado por km se paga hasta el tope;
 * lo que pase del tope queda como excedente (no se paga, se avisa). Sin tope, se paga lo calculado.
 */
export function aplicarTope({ calculado, tope }) {
  requireNumber('Combustible calculado', calculado);
  if (tope == null) return { aplicado: round2(calculado), excedente: 0, topado: false };
  requireNumber('Tope', tope, { allowZero: false });
  const aplicado = Math.min(calculado, tope);
  return { aplicado: round2(aplicado), excedente: round2(calculado - aplicado), topado: calculado > tope };
}

const CATEGORIAS = ['combustible', 'transporte', 'alimentacion', 'hospedaje', 'peajes', 'estacionamiento', 'otros'];

const mismoLugar = (a, b) => a && b && String(a.provincia) === String(b.provincia) && String(a.municipio) === String(b.municipio);
/**
 * Representante sin vehículo (transporte público). Cada día de trabajo es "dentro" si todas sus paradas
 * están en su municipio de residencia, y "fuera" si alguna está en otro municipio.
 * Transporte: un monto por día (dentro o fuera). Comida: un monto por día, solo si la jornada lleva alimentación.
 * tarifas = { transporteDentro, comidaDentro, transporteFuera, comidaFuera } en RD$ por día.
 */
/**
 * Transporte público por día. Un día es "dentro" si todas sus paradas están en la zona de trabajo
 * del representante (esDentro); si una parada sale de la zona, el día es "fuera".
 * Sin zona se usa su municipio de residencia (residencia).
 */
export function calcularTransportePublico({ jornadas, esDentro, residencia, tarifas }) {
  for (const k of ['transporteDentro', 'comidaDentro', 'transporteFuera', 'comidaFuera']) requireNumber(k, tarifas[k]);
  const dentroDe = esDentro ?? ((p) => mismoLugar(p, residencia));
  const dias = new Map();
  for (const j of jornadas) {
    const fuera = (j.paradas ?? []).some((p) => !dentroDe(p));
    const d = dias.get(j.fecha) ?? { fecha: j.fecha, fuera: false, comida: false };
    d.fuera = d.fuera || fuera; d.comida = d.comida || j.conAlimentacion !== false;
    dias.set(j.fecha, d);
  }
  const lista = [...dias.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
  const dentro = lista.filter((d) => !d.fuera); const fuera = lista.filter((d) => d.fuera);
  const transporte = dentro.length * tarifas.transporteDentro + fuera.length * tarifas.transporteFuera;
  const alimentacion = dentro.filter((d) => d.comida).length * tarifas.comidaDentro + fuera.filter((d) => d.comida).length * tarifas.comidaFuera;
  return { diasDentro: dentro.length, diasFuera: fuera.length, transporte: round2(transporte), alimentacion: round2(alimentacion), dias: lista.map((d) => ({ fecha: d.fecha, fuera: d.fuera, comida: d.comida })) };
}

/** Millas por galón (EPA, galón de EE. UU., el mismo que se vende en RD) a km por galón, con un decimal. */
export function mpgAKmPorGalon(mpg) {
  requireNumber('Millas por galón', mpg, { allowZero: false });
  return Math.round(mpg * 1.609344 * 10) / 10;
}

/** Suma categorías de presupuesto. El salario no es una categoría y se rechaza. */
export function calcularPresupuesto(partidas) {
  if ('salario' in partidas) throw new CalculoError('El salario no forma parte de los viáticos.');
  let total = 0; const detalle = {};
  for (const c of CATEGORIAS) {
    const v = partidas[c] ?? 0;
    requireNumber(c, v);
    detalle[c] = round2(v); total += v;
  }
  return { detalle, total: round2(total) };
}

/** Detecta gastos duplicados (misma fecha, categoría, monto y referencia). */
export function detectarDuplicados(gastos) {
  const vistos = new Map(); const duplicados = [];
  for (const g of gastos) {
    const k = [g.fecha, g.categoria, round2(g.monto), (g.referencia ?? '').trim().toLowerCase()].join('|');
    if (vistos.has(k)) duplicados.push({ original: vistos.get(k), duplicado: g }); else vistos.set(k, g);
  }
  return duplicados;
}

// ── Estructura del departamento comercial (PDF): vouchers y recetas ──

/**
 * Comisión de dependientes por vouchers. porcentaje es configurable (ej. 10 = 10 %).
 * vouchers: [{ items: [{ medicamento, monto }] }]
 */
export function calcularComisionVouchers(vouchers, porcentaje) {
  requireNumber('Porcentaje de comisión', porcentaje);
  if (porcentaje > 100) throw new CalculoError('Porcentaje de comisión no es válido.');
  let ventas = 0; const porMedicamento = {};
  for (const v of vouchers) {
    if (!Array.isArray(v.items) || v.items.length === 0) throw new CalculoError('Cada voucher necesita al menos un medicamento.');
    for (const it of v.items) {
      requireNumber(`Monto de ${it.medicamento}`, it.monto);
      ventas += it.monto;
      porMedicamento[it.medicamento] = round2((porMedicamento[it.medicamento] ?? 0) + it.monto);
    }
  }
  return { ventas: round2(ventas), comision: round2(ventas * porcentaje / 100), porMedicamento };
}

/**
 * Alerta de abastecimiento: compara unidades recetadas en la zona contra
 * unidades disponibles en farmacias de la zona. Se alerta cuando lo recetado
 * alcanza el umbral (75 % configurable) del inventario disponible.
 */
export function evaluarAlertaInventario({ unidadesRecetadas, unidadesDisponibles, umbral = 0.75 }) {
  requireNumber('Unidades recetadas', unidadesRecetadas);
  requireNumber('Unidades disponibles', unidadesDisponibles);
  if (umbral <= 0 || umbral > 1) throw new CalculoError('Umbral no es válido.');
  if (unidadesDisponibles === 0) return { alerta: unidadesRecetadas > 0, cobertura: unidadesRecetadas > 0 ? Infinity : 0, faltante: unidadesRecetadas };
  const cobertura = unidadesRecetadas / unidadesDisponibles;
  return { alerta: cobertura >= umbral, cobertura: round2(cobertura), faltante: Math.max(0, unidadesRecetadas - unidadesDisponibles) };
}

/**
 * Semanas del mes (de lunes a domingo, recortadas al mes) para las fechas dadas.
 * Devuelve [{ n, desde, hasta, fechas }] solo con las semanas que tienen alguna fecha.
 */
export function semanasDelMes(mes, fechas) {
  const [y, m] = mes.split('-').map(Number);
  const fin = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const semanas = []; let actual = null;
  for (let d = 1; d <= fin; d++) {
    const f = `${mes}-${String(d).padStart(2, '0')}`;
    const dow = new Date(`${f}T12:00:00Z`).getUTCDay();
    if (!actual || dow === 1) { actual = { n: semanas.length + 1, desde: f, hasta: f, fechas: [] }; semanas.push(actual); }
    actual.hasta = f;
  }
  const set = new Set(fechas);
  for (const s of semanas) s.fechas = [...set].filter((f) => f >= s.desde && f <= s.hasta).sort();
  return semanas.filter((s) => s.fechas.length).map((s, i) => ({ ...s, n: semanas.indexOf(s) + 1 }));
}

/**
 * Desayuno incluido en el hotel: su valor se descuenta de la comida de ese día (el día de la noche fuera).
 * Nunca deja la comida de un día en negativo. comidaPorDia: [{ fecha, monto }]; desayunos: { [fecha]: valor }.
 * Devuelve { descuento, noches, porDia: [{ fecha, descuento }] }.
 */
export function descontarDesayunos(comidaPorDia, desayunos = {}) {
  const porDia = [];
  for (const d of comidaPorDia) {
    const v = Number(desayunos[d.fecha]);
    if (!(v > 0)) continue;
    requireNumber('Comida del día', d.monto);
    const x = round2(Math.min(v, d.monto));
    if (x > 0) porDia.push({ fecha: d.fecha, descuento: x });
  }
  return { descuento: round2(porDia.reduce((s, d) => s + d.descuento, 0)), noches: porDia.length, porDia };
}

/**
 * Venta por unidad suelta de una caja (tabletas, cápsulas, sobres). El precio por unidad es el costo a farmacia:
 * precio de la caja ÷ unidades por caja. La farmacia suma su margen encima (referencia, no se impone).
 */
export function precioPorUnidad(precioCaja, unidadesPorCaja) {
  const p = Number(precioCaja); const u = Number(unidadesPorCaja);
  if (!(p > 0) || !Number.isInteger(u) || u < 1) return null;
  return Math.round((p / u) * 100) / 100;
}
/** Equivalente en cajas de una cantidad: por caja es la misma; por unidad, unidades ÷ unidades por caja (3 decimales). */
export function cajasEquivalentes(cantidad, forma, unidadesPorCaja) {
  const c = Number(cantidad) || 0;
  if (forma !== 'unidad') return c;
  const u = Number(unidadesPorCaja);
  return u > 0 ? Math.round((c / u) * 1000) / 1000 : c;
}
/** Precio de venta de referencia con el margen de la farmacia: costo × (1 + margen). Márgenes en porcentaje. */
export function conMargen(costo, margenPct) {
  const c = Number(costo); const m = Number(margenPct);
  if (!(c > 0) || !(m >= 0)) return null;
  return Math.round(c * (1 + m / 100) * 100) / 100;
}

/** Margen general de las farmacias sobre el costo, si nadie lo configuró. */
export const MARGEN_FARMACIA_DEFECTO = 15;
/** Margen que aplica a un producto: el suyo si lo tiene; si no, el general. */
export function margenDe(medicamento, margenGeneral = MARGEN_FARMACIA_DEFECTO) {
  const propio = medicamento?.margenFarmacia;
  return propio != null && propio !== '' && Number.isFinite(Number(propio)) ? Number(propio) : Number(margenGeneral ?? MARGEN_FARMACIA_DEFECTO);
}
/** Precio en farmacia: el costo con el margen (el mismo cálculo de conMargen). */
export function precioFarmacia(costo, margenPct) { return conMargen(costo, margenPct); }
/** Margen válido: de 0 a 300 %, con hasta 2 decimales. Devuelve el número o null si no es válido. */
export function leerMargen(v) {
  const n = Number(String(v ?? '').replace(',', '.').replace('%', '').trim());
  if (String(v ?? '').trim() === '' || !Number.isFinite(n) || n < 0 || n > 300) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Unidades por caja leídas de la presentación o del nombre, cuando el catálogo no las tiene:
 * "C/30 Cápsulas", "Caja x 30", "x30", "30 tabletas", "10 supositorios". Jarabes ("120 ml") → null. De 2 a 1,000.
 */
export function unidadesDePresentacion(...textos) {
  const t = textos.filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const m = t.match(/\bc\s*\/\s*(\d{1,4})\b/) ?? t.match(/(?:\bcaja|\bfrasco|\bblister|\bpaquete)?\s*\bx\s*(\d{1,4})\b(?!\s*(?:mg|ml|g|mcg|%))/)
    ?? t.match(/\b(\d{1,4})\s*(?:tabletas?|tabs?|capsulas?|caps|comprimidos?|grageas?|supositorios?|ovulos?|sobres?|unidades|und)\b/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 2 && n <= 1000 ? n : null;
}
/** Unidades por caja de un producto: las del catálogo; si faltan, las de su presentación. */
export function unidadesEfectivas(m) {
  const u = Number(m?.unidadesPorCaja);
  return Number.isInteger(u) && u >= 1 ? u : unidadesDePresentacion(m?.presentacion, m?.nombre);
}
