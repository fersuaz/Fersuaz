// Desempeño Comercial: metas por período y territorio, y resultados (dashboard, panel del representante, comparador).
// Seguridad: los resultados se arman en el servidor solo con los territorios que el actor puede ver
// (visiblesPara: gestión = todos; representante = donde está activo y vigente en el equipo).
// Un representante recibe la venta neta de SU posición: vendedor = bruta − NC; visitador y promotor = solo éticos.
import { AuthError as HttpError } from './auth.js';
import { EDITAN, CONSULTAN, ordenTerritorio } from './desempeno-territorios.js';
import { indicadores, resumenComparacion, netaSegun, deduccionesSegun, modoDe, repartir, mesAnterior, MODOS, ventaEnRango } from './desempeno-calculo.js';
import { fechaDelMes } from './data.js';
import { recetaCuenta } from './comercial.js';

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
/** Meta general que el negocio fijó por período (prevalece sobre los objetivos del archivo). */
export const METAS_GENERALES_INICIALES = Object.freeze({ '2026-11': 5940000 });

export function createDesempenoResultados({ data, users, audit, territorios, hoy, metasAuto = null }) {
  const activo = (u) => u?.status === 'activo';
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (f) => { throw new HttpError(422, 'Revisa los campos marcados.', f); };
  const edita = (u) => activo(u) && EDITAN.includes(u.role);
  const consulta = (u) => activo(u) && CONSULTAN.includes(u.role);
  const periodoValido = (p) => { if (!MES.test(String(p ?? ''))) invalido({ periodo: 'Elige el mes y el año.' }); return p; };

  async function metaGeneral(periodo) {
    const g = (await data.list('metasGenerales', { periodo }))[0];
    return g ? { meta: g.meta, fuente: 'configurada', motivo: g.motivo ?? null } : METAS_GENERALES_INICIALES[periodo] ? { meta: METAS_GENERALES_INICIALES[periodo], fuente: 'oficial' } : { meta: null, fuente: null };
  }
  /** Reporte publicado de un período (la versión vigente) y sus líneas por territorio. */
  /** Cortes diarios del mes: cada carga diaria (publicada, reemplazada o en revisión sin errores), la última por día. */
  async function cortesDe(periodo) {
    const reps = (await data.list('reportesVentas', { periodo })).filter((r) => r.resumen?.fecha?.dia && (['publicado', 'reemplazado'].includes(r.estado) || (r.estado === 'borrador' && !r.resumen?.validaciones?.errores?.length)))
      .sort((a, b) => a.version - b.version);
    const porDia = new Map(); for (const r of reps) porDia.set(r.resumen.fecha.dia, r);
    return Promise.all([...porDia.values()].map(async (r) => ({ dia: r.resumen.fecha.dia, reporte: r,
      porTerritorio: new Map((await data.list('reportesVentasLineas', { reporteId: r.id })).filter((l) => l.territorioId).map((l) => [l.territorioId, l])) })));
  }
  async function publicado(periodo) {
    const r = (await data.list('reportesVentas', { periodo, estado: 'publicado' }))[0];
    if (!r) return null;
    const lineas = await data.list('reportesVentasLineas', { reporteId: r.id });
    return { reporte: r, porTerritorio: new Map(lineas.filter((l) => l.territorioId).map((l) => [l.territorioId, l])) };
  }
  /**
   * Metas por territorio. La meta base sale sola de Metas por etapas: en el mes en curso y los siguientes, al momento;
   * en los meses pasados, la que quedó guardada al cerrar (o, si no se guardó, la calculada). El reajuste es manual.
   */
  /** Metas por etapas del período, solo si ya hay algún visitador o PVC configurado con territorio (si no, modo manual). */
  async function autoDe(periodo) { if (!metasAuto) return null; const a = await metasAuto(periodo); return a.porTerritorio.size ? a : null; }
  async function metasDe(periodo) {
    const guardadas = new Map((await data.list('metasTerritorio', { periodo })).map((m) => [m.territorioId, m]));
    const a = await autoDe(periodo); if (!a) return guardadas;
    const auto = a.porTerritorio;
    const vivo = periodo >= hoy().slice(0, 7);
    const out = new Map();
    for (const [tid, m] of guardadas) out.set(tid, vivo && auto ? { ...m, metaBase: auto.get(tid)?.base ?? 0 } : m);
    for (const [tid, a] of auto ?? []) if (!out.has(tid)) out.set(tid, { territorioId: tid, metaBase: a.base, reajuste: 0, auto: true });
    return out;
  }

  // ------------------------------------------------------------------ metas
  async function verMetas(actor, { periodo } = {}) {
    permitir(consulta(actor), 'Solo la gestión ve la configuración de metas.');
    periodoValido(periodo);
    const [ts, ms, g0, pub, auto] = await Promise.all([data.list('territorios'), metasDe(periodo), metaGeneral(periodo), publicado(periodo), autoDe(periodo)]);
    // Objetivos del archivo: del reporte publicado o, si no hay, de la última carga del mes.
    let fuente = pub;
    if (!fuente) { const u = (await data.list('reportesVentas', { periodo })).filter((r) => r.estado !== 'descartado').sort((a, b) => b.version - a.version)[0]; if (u) fuente = { porTerritorio: new Map((await data.list('reportesVentasLineas', { reporteId: u.id })).filter((l) => l.territorioId).map((l) => [l.territorioId, l])) }; }
    const filas = ts.filter((t) => t.estado === 'activo').sort(ordenTerritorio).map((t) => {
      const m = ms.get(t.id); const obj = fuente?.porTerritorio.get(t.id)?.objetivoArchivo ?? null;
      return { territorioId: t.id, codigo: t.codigo, nombre: t.nombre, objetivoArchivo: obj, metaBase: m?.metaBase ?? (auto ? 0 : null), reajuste: m?.reajuste ?? 0, meta: m ? r2(m.metaBase + (m.reajuste ?? 0)) : auto ? 0 : null, motivo: m?.motivo ?? null,
        reps: auto?.porTerritorio.get(t.id)?.reps ?? [] };
    });
    // Con Metas por etapas, la meta general es la suma de las metas base (no se escribe).
    const g = auto ? { meta: r2(filas.reduce((s, f) => s + (f.metaBase ?? 0), 0)), fuente: 'etapas' } : g0;
    const propuesta = g.meta ? repartir(g.meta, filas.map((f) => f.objetivoArchivo ?? 0)) : null;
    const sumaBase = r2(filas.reduce((s, f) => s + (f.metaBase ?? 0), 0));
    return { periodo, general: g.meta, generalFuente: g.fuente, generalMotivo: g.motivo ?? null, puedeEditar: edita(actor), publicado: Boolean(pub),
      objetivosArchivo: r2(filas.reduce((s, f) => s + (f.objetivoArchivo ?? 0), 0)), sumaBase, sumaReajustes: r2(filas.reduce((s, f) => s + (f.reajuste ?? 0), 0)),
      cuadra: g.meta != null && Math.abs(sumaBase - g.meta) < 0.01,
      automatica: Boolean(auto), sinTerritorio: auto?.sinTerritorio ?? [],
      items: filas.map((f, i) => ({ ...f, propuesta: !auto && propuesta && filas.some((x) => x.objetivoArchivo) ? propuesta[i] : null })) };
  }

  async function guardarMetas(actor, { periodo, general, metas, motivo } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia cambian las metas.');
    periodoValido(periodo);
    const e = {}; const mot = String(motivo ?? '').trim().slice(0, 300);
    if (mot.length < 3) e.motivo = 'Escribe el motivo del cambio (queda en el historial).';
    const auto = (await autoDe(periodo))?.porTerritorio ?? null;
    const ts = new Map((await data.list('territorios')).map((t) => [t.id, t]));
    // Con Metas por etapas la meta base no se escribe: se guarda la calculada (queda como foto del mes) y solo cambia el reajuste.
    const lista = (Array.isArray(metas) ? metas : []).map((m) => (auto && ts.has(m?.territorioId) ? { ...m, metaBase: auto.get(m.territorioId)?.base ?? 0 } : m));
    const g = auto ? r2(lista.reduce((s, m) => s + (Number(m.metaBase) || 0), 0)) : Number(String(general ?? '').replace(/,/g, ''));
    if (!auto && !(g > 0 && g < 1e10)) e.general = 'Escribe la meta general del mes en RD$.';
    const limpias = [];
    lista.forEach((m, i) => {
      const base = Number(String(m?.metaBase ?? '').replace(/,/g, '')); const aj = m?.reajuste === '' || m?.reajuste == null ? 0 : Number(String(m.reajuste).replace(/,/g, ''));
      if (!ts.has(m?.territorioId)) e[`metas.${i}`] = 'Territorio desconocido.';
      else if (!(base >= 0 && base < 1e10)) e[`metas.${i}.metaBase`] = `${ts.get(m.territorioId).codigo}: escribe la meta en RD$.`;
      else if (!Number.isFinite(aj) || Math.abs(aj) > 1e10) e[`metas.${i}.reajuste`] = `${ts.get(m.territorioId).codigo}: el reajuste no es válido.`;
      else limpias.push({ territorioId: m.territorioId, metaBase: r2(base), reajuste: r2(aj) });
    });
    if (!limpias.length && !Object.keys(e).length) e.metas = 'Escribe la meta de los territorios.';
    if (!auto && !Object.keys(e).length) {
      const suma = r2(limpias.reduce((s, m) => s + m.metaBase, 0));
      if (Math.abs(suma - g) >= 0.01) e.metas = `Las metas base suman ${suma.toLocaleString('es-DO', { minimumFractionDigits: 2 })} y la meta general es ${g.toLocaleString('es-DO', { minimumFractionDigits: 2 })}: deben ser iguales. Los reajustes van aparte.`;
    }
    if (Object.keys(e).length) invalido(e);
    const antesG = (await data.list('metasGenerales', { periodo }))[0];
    if (antesG) await data.update('metasGenerales', antesG.id, { meta: r2(g), motivo: mot, actualizadoPor: actor.id });
    else await data.insert('metasGenerales', { periodo, meta: r2(g), motivo: mot, actualizadoPor: actor.id });
    const actuales = new Map((await data.list('metasTerritorio', { periodo })).map((m) => [m.territorioId, m])); const cambios = [];
    for (const m of limpias) {
      const a = actuales.get(m.territorioId);
      if (a && a.metaBase === m.metaBase && (a.reajuste ?? 0) === m.reajuste) continue;
      cambios.push({ codigo: ts.get(m.territorioId).codigo, antes: a ? { metaBase: a.metaBase, reajuste: a.reajuste ?? 0 } : null, despues: { metaBase: m.metaBase, reajuste: m.reajuste } });
      if (a) await data.update('metasTerritorio', a.id, { metaBase: m.metaBase, reajuste: m.reajuste, motivo: mot, actualizadoPor: actor.id });
      else await data.insert('metasTerritorio', { periodo, territorioId: m.territorioId, metaBase: m.metaBase, reajuste: m.reajuste, motivo: mot, actualizadoPor: actor.id });
    }
    await audit({ actorId: actor.id, action: 'metas_desempeno_guardadas', entity: 'metas_desempeno', entityId: periodo, before: { general: antesG?.meta ?? null }, after: { general: r2(g), motivo: mot, cambios } });
    return verMetas(actor, { periodo });
  }

  // ------------------------------------------------------------------ resultados
  /**
   * Resultados de un período para el actor. modo: el del representante (por su posición) o, para la gestión,
   * el que pida ('vendedor' | 'etica'). anterior: período a comparar (por defecto, el mes anterior).
   */
  async function resultados(actor, { periodo, anterior, modo, desde, hasta } = {}) {
    const vis = await territorios.visiblesPara(actor);
    const gestion = vis === null;
    const m = gestion ? (modo === 'vendedor' ? 'vendedor' : 'etica') : modoDe(actor.position);
    const publicados = (await data.list('reportesVentas', { estado: 'publicado' })).map((r) => r.periodo).sort();
    const p = periodo ? periodoValido(periodo) : publicados.at(-1);
    const base = { periodo: p ?? null, periodos: [...publicados].reverse(), modo: m, modoTexto: MODOS[m], gestion };
    const ts = (await data.list('territorios')).filter((t) => (vis === null || vis.has(t.id))).sort(ordenTerritorio);
    if (!p) return { ...base, publicado: null, territorios: [], consolidado: null, evolucion: [], comparacion: null };
    const ant = anterior ? periodoValido(anterior) : mesAnterior(p);
    const [pubAMes, pubBMes, metas, gen] = await Promise.all([publicado(p), publicado(ant), metasDe(p), metaGeneral(p)]);
    let pubA = pubAMes; let pubB = pubBMes; let rango = null;
    // Comparar un rango de días (p. ej. del 1 al 11) de los dos meses, con las cargas diarias de cada uno.
    if (desde != null || hasta != null) {
      const d = Number(desde) || 1; const h = Number(hasta) || 31;
      if (!Number.isInteger(d) || !Number.isInteger(h) || d < 1 || h > 31 || d > h) invalido({ desde: 'Elige los días: desde el 1 hasta el 31, y "desde" no puede pasar de "hasta".' });
      const [ra, rb] = await Promise.all([cortesDe(p).then((c) => ventaEnRango(c, d, h)), cortesDe(ant).then((c) => ventaEnRango(c, d, h))]);
      const info = (x) => (x ? { desde: x.desdeReal, hasta: x.hastaReal, exacto: x.exacto, sinVenta: Boolean(x.sinVenta) } : null);
      rango = { desde: d, hasta: h, actual: info(ra), anterior: info(rb) };
      pubA = ra ? { reporte: pubAMes?.reporte, porTerritorio: ra.porTerritorio } : null;
      pubB = rb ? { reporte: pubBMes?.reporte, porTerritorio: rb.porTerritorio } : null;
    }
    const fila = (t) => {
      const l = pubA?.porTerritorio.get(t.id); const lb = pubB?.porTerritorio.get(t.id); const mt = metas.get(t.id);
      const meta = mt ? r2(mt.metaBase + (mt.reajuste ?? 0)) : null;
      const neta = l ? netaSegun(l, m) : 0;
      return { territorioId: t.id, codigo: t.codigo, nombre: t.nombre, lugares: t.lugares ?? [], conVenta: Boolean(l),
        bruta: r2(l?.ventaBruta ?? 0), generico: r2(l?.generico ?? 0), populares: r2(l?.populares ?? 0), suministro: r2(l?.suministro ?? 0), notaCredito: r2(l?.notaCredito ?? 0),
        deducciones: l ? deduccionesSegun(l, m) : 0, ...indicadores({ neta, meta, anterior: pubB ? (lb ? netaSegun(lb, m) : 0) : null }),
        ...(gestion ? { netaVendedor: r2(l?.netaVendedor ?? 0), netaEtica: r2(l?.netaEtica ?? 0) } : {}) };
    };
    const filas = ts.filter((t) => t.estado === 'activo' || pubA?.porTerritorio.has(t.id)).map(fila);
    const sum = (k) => r2(filas.reduce((s, f) => s + (f[k] ?? 0), 0));
    const metaTot = filas.some((f) => f.meta != null) ? sum('meta') : gestion ? gen.meta : null;
    const consolidado = { bruta: sum('bruta'), deducciones: sum('deducciones'), notaCredito: sum('notaCredito'),
      ...indicadores({ neta: sum('neta'), meta: metaTot, anterior: pubB ? sum('anterior') : null }), metaGeneral: gestion ? gen.meta : null };
    // Evolución: últimos 6 meses publicados, solo con los territorios visibles.
    const evolucion = [];
    for (const q of publicados.filter((x) => x <= p).slice(-6)) {
      const pq = q === p ? pubAMes : await publicado(q); const mq = q === p ? metas : await metasDe(q);
      const neta = r2(filas.reduce((s, f) => { const l = pq?.porTerritorio.get(f.territorioId); return s + (l ? netaSegun(l, m) : 0); }, 0));
      const metaQ = filas.reduce((s, f) => { const x = mq.get(f.territorioId); return x ? s + x.metaBase + (x.reajuste ?? 0) : s; }, 0);
      evolucion.push({ periodo: q, neta, meta: metaQ ? r2(metaQ) : null });
    }
    let recetas = null;
    if (!gestion && actor.position === 'Promotora') {
      recetas = (await data.list('recetas', { promotoraId: actor.id, ...fechaDelMes(p) })).filter((r) => r.promotoraId === actor.id && recetaCuenta(r) && String(r.fecha).startsWith(p)).length;
    }
    return { ...base, periodo: p, anterior: ant, anteriorPublicado: Boolean(pubB), rango,
      publicado: pubAMes ? { version: pubAMes.reporte.version, fecha: pubAMes.reporte.publicadoAt, alDia: pubAMes.reporte.resumen?.fecha?.dia ?? null, cierre: pubAMes.reporte.resumen?.fecha?.fuente === 'cierre' } : null,
      territorios: filas, consolidado, evolucion, comparacion: pubB && (!rango || pubA) ? resumenComparacion(filas) : null, recetasAprobadas: recetas };
  }

  return { verMetas, guardarMetas, resultados };
}
