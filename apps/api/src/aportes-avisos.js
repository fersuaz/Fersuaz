// Avisos para el médico: resumen de su mes, de sus pagos y sugerencias del departamento comercial.
// Funciones puras (sin datos ni red), con pruebas. Montos en RD$.
const RD = (n) => `RD$ ${(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmt = (n) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const nombreMes = (m) => `${MESES[Number(String(m).slice(5, 7)) - 1]} ${String(m).slice(0, 4)}`;

/**
 * Sugerencias concretas para mejorar el rendimiento, según el resultado del mes y el ciclo.
 * anual: `ciclo` (liquidarCicloAnual) y `config`; mensual/rango: el `periodo` cerrado y la `config`.
 * Máximo 4, de lo más urgente a lo menos.
 */
export function sugerencias({ tipo, periodo, ciclo = null, config = {}, nombres = new Map() }) {
  const nom = (id) => nombres.get(id) ?? 'tu medicamento';
  const out = [];
  if (tipo === 'anual') {
    const quedan = ciclo ? Math.max(0, ciclo.meta - ciclo.cerrados) : 0;
    const delMes = new Map((periodo?.resultado?.meds ?? []).map((m) => [m.medicamentoId, m]));
    for (const d of ciclo?.detalle ?? []) {
      const faltan = Math.max(0, d.minimos - d.meses);
      const cat = (config.categorias ?? []).find((c) => c.id === delMes.get(d.medicamentoId)?.categoria);
      if (faltan > 0 && faltan > quedan) out.push({ p: 1, t: `${nom(d.medicamentoId)} ya no llega a sus ${fmt(d.minimos)} meses con receta en este ciclo: lo que genere pasa al ciclo siguiente. Mantén la receta todos los meses para no perderlo.` });
      else if (faltan > 0) out.push({ p: 2, t: `A ${nom(d.medicamentoId)} le falta${faltan === 1 ? '' : 'n'} ${fmt(faltan)} mes${faltan === 1 ? '' : 'es'} con receta (lleva ${fmt(d.meses)} de ${fmt(d.minimos)}) para cobrar ${RD(d.monto)}. Quedan ${fmt(quedan)} mes(es) del ciclo.` });
      if (delMes.has(d.medicamentoId) && !(delMes.get(d.medicamentoId).pct > 0)) out.push({ p: 3, t: `En ${nombreMes(periodo.mes)} no hubo recetas aprobadas de ${nom(d.medicamentoId)}. Cada mes con receta cuenta para tus meses mínimos.` });
      else if (cat?.modo === 'rangos' && d.pctPromedio < 100) out.push({ p: 4, t: `${nom(d.medicamentoId)} va en ${fmt(d.pctPromedio)} % de prescripción promedio. Con más cajas al mes${cat.unidadesRequeridas ? ` (la meta es ${fmt(cat.unidadesRequeridas)})` : ''} sube de tramo, hasta ${RD(cat.monto)}.` });
    }
    if (!out.length && ciclo?.detalle?.length) out.push({ p: 9, t: 'Vas muy bien: todos tus medicamentos cumplen sus meses mínimos. Mantén la constancia hasta cerrar el ciclo.' });
  } else if (tipo === 'mensual') {
    const meds = periodo?.resultado?.meds ?? [];
    if (!meds.some((m) => m.elegible && m.pct > 0)) out.push({ p: 1, t: `En ${nombreMes(periodo.mes)} no hubo recetas aprobadas de tus medicamentos del programa. El aporte del mes depende de que recetes al menos uno.` });
    else if (!(periodo.pagable > 0)) out.push({ p: 2, t: 'Tu aporte del mes quedó en espera: se paga, junto con lo acumulado, el primer mes en que un medicamento llegue a sus meses mínimos con receta.' });
    else out.push({ p: 9, t: 'Cumpliste este mes. Mantén las recetas para seguir cobrando cada mes.' });
  } else if (tipo === 'rango') {
    const r = periodo?.resultado ?? {}; const n = Number(r.recetas) || 0;
    if (Array.isArray(config.tabla)) {
      const sig = r.siguiente; const rg = r.rango;
      const tramo = (x) => (x.max == null ? `${fmt(x.min)} o más` : `de ${fmt(x.min)} a ${fmt(x.max)}`);
      if (!rg && sig) out.push({ p: 1, t: `Tuviste ${fmt(n)} receta(s) válida(s). Con ${fmt(sig.faltan)} más llegas al primer rango (${tramo(sig)} recetas).` });
      else if (rg && sig) out.push({ p: 2, t: `Estás en el rango ${tramo(rg)} recetas. Con ${fmt(sig.faltan)} receta(s) más pasas al rango ${tramo(sig)}.` });
      else if (rg) out.push({ p: 9, t: `Estás en el rango más alto (${tramo(rg)} recetas). Mantén el ritmo.` });
      else out.push({ p: 1, t: `En ${nombreMes(periodo.mes)} no hubo recetas válidas.` });
    } else {
      const min = Number(config.minRecetas) || 0;
      if (min && n < min) out.push({ p: 1, t: `Te falta${min - n === 1 ? '' : 'ron'} ${fmt(min - n)} receta(s) para el mínimo de ${fmt(min)} al mes.` });
      else if (n) out.push({ p: 9, t: `Sumaste ${fmt(n)} receta(s) válidas. Cada receta más cuenta.` });
      else out.push({ p: 1, t: `En ${nombreMes(periodo.mes)} no hubo recetas válidas. Cada receta con medicamentos del programa cuenta.` });
    }
  }
  return out.sort((a, b) => a.p - b.p).slice(0, 4).map((x) => x.t);
}

/** Aviso del mes cerrado para el médico: lo recetado, su resultado y las sugerencias. */
export function avisoMes({ tipo, periodo, ciclo = null, config = {}, nombres = new Map(), mensaje = null }) {
  const meds = (periodo.resultado?.meds ?? []).filter((m) => m.cajas > 0 || m.pct > 0);
  const rg = periodo.resultado?.rango;
  const recetado = tipo === 'rango' ? `${fmt(periodo.resultado?.recetas)} receta(s) válida(s)${rg ? `, rango ${rg.max == null ? `${fmt(rg.min)} o más` : `de ${fmt(rg.min)} a ${fmt(rg.max)}`}` : ''}.`
    : meds.length ? meds.map((m) => `${nombres.get(m.medicamentoId) ?? 'Medicamento'}: ${m.cajas != null ? `${fmt(m.cajas)} caja(s), ` : ''}${fmt(m.pct)} % de prescripción`).join('; ') + '.'
      : 'Sin recetas aprobadas de tus medicamentos del programa.';
  // Sin montos (prototipo aprobado): el médico ve si el mes quedó aprobado y cómo va su ciclo.
  const resultado = tipo === 'anual'
    ? (ciclo ? `Ciclo ${ciclo.cerrados >= ciclo.meta ? 'completo' : `en curso: ${fmt(ciclo.cerrados)} de ${fmt(ciclo.meta)} meses`}.` : '')
    : tipo === 'rango' && !(periodo.generado > 0) ? 'Este mes no llegó a la meta de recetas del rango.'
      : `${nombreMes(periodo.mes)} quedó aprobado. Te avisaremos cuando esté completo.`;
  const sug = sugerencias({ tipo, periodo, ciclo, config, nombres });
  const partes = [`Recetado en ${nombreMes(periodo.mes)}: ${recetado}`, resultado, sug.length ? `Sugerencias del departamento comercial: ${sug.join(' ')}` : '', mensaje ? `Mensaje del departamento comercial: ${mensaje}` : ''].filter(Boolean);
  return { titulo: `${nombreMes(periodo.mes)}: mes aprobado`, texto: partes.join('\n\n'), sugerencias: sug };
}

/** Aviso de pago al médico. */
export function avisoPago({ meses = [], titulo = '' } = {}) {
  // Sin montos (prototipo aprobado): solo "mes aprobado y completo".
  const ms = [...new Set(meses.map((m) => String(m).slice(0, 7)))].sort();
  const cuando = ms.length > 1 ? `${nombreMes(ms[0])} a ${nombreMes(ms.at(-1))}` : ms.length ? nombreMes(ms[0]) : titulo;
  const plural = ms.length > 1;
  return { titulo: `${cuando[0]?.toUpperCase() ?? ''}${cuando.slice(1)}: ${plural ? 'meses aprobados y completos' : 'mes aprobado y completo'}`, texto: 'Gracias por acompañarnos un mes más. Puedes ver tus meses y los medicamentos con los que nos apoyas en Mi apoyo.' };
}
