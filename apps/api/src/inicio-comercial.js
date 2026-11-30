// Resumen comercial del mes para el panel de inicio de gestión: lo recetado y lo vendido (aprobado),
// comparado con el mes anterior y repartido por provincia. Funciones puras, con pruebas.
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Totales de un conjunto de líneas de KPI (ver kpis.js#lineasDe). */
export function totalesComerciales(lineas = []) {
  const recetas = new Set(); const vouchers = new Set(); const medicos = new Set();
  let cajasRecetadas = 0; let volumenRecetado = 0; let cajasVendidas = 0; let ventas = 0;
  for (const l of lineas) {
    if (l.tipo === 'receta') { recetas.add(l.docId); cajasRecetadas += Number(l.cajas) || 0; volumenRecetado += Number(l.monto) || 0; if (l.medicoId) medicos.add(l.medicoId); }
    else if (l.tipo === 'voucher') { vouchers.add(l.docId); cajasVendidas += Number(l.cajas) || 0; ventas += Number(l.monto) || 0; }
  }
  return { recetas: recetas.size, cajasRecetadas: r2(cajasRecetadas), volumenRecetado: r2(volumenRecetado), medicos: medicos.size, vouchers: vouchers.size, cajasVendidas: r2(cajasVendidas), ventas: r2(ventas) };
}

/** Cambio frente al mes anterior en %, o null si el mes anterior fue cero (no se puede comparar). */
export function cambio(actual, anterior) {
  if (!anterior) return null;
  return Math.round(((actual - anterior) / anterior) * 100);
}

/** Resumen del mes: totales, cambio contra el anterior, por provincia y los medicamentos con más cajas. */
export function resumenComercial(lineas = [], lineasAnterior = []) {
  const t = totalesComerciales(lineas); const a = totalesComerciales(lineasAnterior);
  const porProv = new Map();
  for (const l of lineas) {
    const k = l.provincia ?? 'Sin provincia';
    const x = porProv.get(k) ?? { nombre: k, lineas: [] }; x.lineas.push(l); porProv.set(k, x);
  }
  const provincias = [...porProv.values()].map((x) => { const s = totalesComerciales(x.lineas); return { nombre: x.nombre, recetas: s.recetas, cajasRecetadas: s.cajasRecetadas, ventas: s.ventas, cajasVendidas: s.cajasVendidas, medicos: s.medicos }; })
    .sort((p, q) => q.cajasRecetadas + q.cajasVendidas - (p.cajasRecetadas + p.cajasVendidas) || p.nombre.localeCompare(q.nombre, 'es'));
  const porMed = new Map();
  for (const l of lineas) { const k = l.medicamentoId ?? l.medicamento; const x = porMed.get(k) ?? { nombre: l.medicamento ?? 'Medicamento', recetadas: 0, vendidas: 0 }; if (l.tipo === 'receta') x.recetadas += Number(l.cajas) || 0; else x.vendidas += Number(l.cajas) || 0; porMed.set(k, x); }
  const medicamentos = [...porMed.values()].map((x) => ({ ...x, recetadas: r2(x.recetadas), vendidas: r2(x.vendidas), valor: r2(x.recetadas + x.vendidas) }))
    .sort((p, q) => q.valor - p.valor || p.nombre.localeCompare(q.nombre, 'es')).slice(0, 6);
  const cambios = Object.fromEntries(Object.keys(t).map((k) => [k, cambio(t[k], a[k])]));
  return { ...t, anterior: a, cambios, provincias, medicamentos };
}

/** Estado en palabras para una barra de avance: ≥ 80 % va bien, 50 a 79 % atención, menos de 50 % hay que empujar. */
export function estadoAvance(porcentaje) {
  if (porcentaje == null) return 'sin_meta';
  if (porcentaje >= 80) return 'bien';
  if (porcentaje >= 50) return 'atencion';
  return 'empujar';
}
