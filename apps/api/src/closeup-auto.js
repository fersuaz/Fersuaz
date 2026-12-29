/**
 * Close Up automático (29/12/2026): con el archivo de Close-Up más reciente que se aplicó (el «último mes»), llena el
 * reporte del mes de cada médico del programa de aportes: por cada medicamento de FERSUAZ, su categoría (C1 a C7) y su
 * % de prescripción. El médico se busca por la ficha unida al aplicar el archivo o, si no, por su matrícula.
 *
 * - Queda «Guardado, sin enviar»: la gestión revisa y envía. Nunca se envía solo.
 * - Un reporte ya enviado ese mes no se toca.
 * - Solo mercados de FERSUAZ (los genéricos no) y ligados a un medicamento del catálogo (por la configuración de
 *   «Mercados de Close-Up» o por la marca del nombre).
 * Corre al aplicar un archivo, con el botón «Llenar desde el archivo» y cada día 20 del mes (ver recordatorios.js).
 */
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { esMercadoFersuaz, marcaDe, nombreMercado } from './closeup-vistas.js';

const EDITAN = ['administrador', 'gerencia'];
const cerrada = (p) => p.estadoManual === 'cerrado' || p.estadoManual === 'cancelado';

/**
 * Cálculo puro: los reportes que se escriben. `registros` del archivo; `mercados` de la configuración;
 * `meds` del catálogo; `medicos` y `parts` (participaciones); `existentes` del mes; `cats` (C1…C7).
 */
export function armarReportes({ registros = [], mercados = [], meds = [], medicos = [], parts = [], existentes = [], cats = [] }) {
  const activos = meds.filter((m) => m.activo !== false && m.estado !== 'inactivo' && m.estado !== 'rechazado');
  const porId = new Map(activos.map((m) => [m.id, m]));
  const porMarca = new Map(); for (const m of activos) { const k = marcaDe(m.nombre); if (k && !porMarca.has(k)) porMarca.set(k, m); }
  const fila = new Map(mercados.map((x) => [x.mercado, x]));
  const marcas = new Set(porMarca.keys());
  const catIds = new Set(cats.map((c) => c.id));
  const sinLigar = new Set();
  const medDe = (merc) => {
    const f = fila.get(merc);
    if (f?.medicamentoId && porId.has(f.medicamentoId)) return porId.get(f.medicamentoId);
    return porMarca.get(marcaDe(nombreMercado(merc))) ?? null;
  };
  const delPrograma = new Set(parts.filter((p) => !cerrada(p)).map((p) => p.medicoId));
  // Categoría de cada medicamento según el aporte del médico (la regla del programa); si no está, la del archivo.
  const catPrograma = new Map();
  for (const p of parts.filter((x) => !cerrada(x))) for (const m of p.medicamentos ?? []) if (m.categoria) catPrograma.set(`${p.medicoId}|${m.medicamentoId}`, m.categoria);
  const porMatricula = new Map(medicos.filter((m) => m.matricula && m.estado !== 'inactivo').map((m) => [String(m.matricula), m.id]));
  const enviados = new Set(existentes.filter((r) => r.enviadoAt).map((r) => r.medicoId));
  // Registro del archivo de cada médico del programa (por ficha unida o por matrícula).
  const deMedico = new Map();
  for (const r of registros) {
    if (r.tipo && r.tipo !== 'medico') continue;
    const id = r.medicoId ?? (r.matricula ? porMatricula.get(String(r.matricula)) : null);
    if (!id || !delPrograma.has(id)) continue;
    const x = deMedico.get(id) ?? {};
    for (const [merc, v] of Object.entries(r.mercados ?? {})) {
      const [cat, pct] = Array.isArray(v) ? v : [v?.cat, v?.pct];
      x[merc] = x[merc] ? [Math.min(x[merc][0], cat), x[merc][1] + Number(pct || 0)] : [cat, Number(pct || 0)];
    }
    deMedico.set(id, x);
  }
  const escribir = []; let yaEnviados = 0;
  for (const [medicoId, mercs] of deMedico) {
    if (enviados.has(medicoId)) { yaEnviados++; continue; }
    const items = new Map();
    for (const [merc, [cat, pct]] of Object.entries(mercs)) {
      if (!esMercadoFersuaz(merc, fila.get(merc), marcas)) continue;
      const med = medDe(merc); if (!med) { sinLigar.add(merc); continue; }
      const categoria = catPrograma.get(`${medicoId}|${med.id}`) ?? `C${Number(cat)}`; if (!catIds.has(categoria)) continue;
      const p = Math.min(100, Math.max(0, Math.round(Number(pct) * 100) / 100));
      const ya = items.get(med.id);
      if (!ya || p > ya.pct) items.set(med.id, { categoria, medicamentoId: med.id, medicamento: med.nombre, pct: p });
    }
    escribir.push({ medicoId, items: [...items.values()].sort((a, b) => a.categoria.localeCompare(b.categoria, 'es', { numeric: true }) || b.pct - a.pct) });
  }
  return { escribir, yaEnviados, sinDatos: [...delPrograma].filter((id) => !deMedico.has(id)).length, mercadosSinLigar: [...sinLigar].sort() };
}

export function createCloseUpAuto({ data, vigente, configAnual = async () => null, audit = async () => {}, notificarRoles = async () => {} }) {
  const activo = (u) => u?.status === STATUS.ACTIVO;
  const categorias = async () => (await configAnual())?.config?.categorias ?? [];
  /** Llena los reportes del último mes con archivo. actor null = tarea programada. */
  async function llenar(actor = null, { avisar = false } = {}) {
    if (actor && !(activo(actor) && EDITAN.includes(actor.role))) throw new HttpError(403, 'Solo la administración o la gerencia llenan el Close Up desde el archivo.');
    const v = await vigente();
    if (!v) {
      if (avisar) await notificarRoles(EDITAN, { tipo: 'closeup', titulo: 'Falta el archivo de Close-Up', texto: 'No hay ningún archivo de Close-Up aplicado. Súbelo en Close Up para llenar el reporte de los médicos.', enlace: '#closeUp' });
      return { mes: null, llenados: 0, yaEnviados: 0, sinDatos: 0, mercadosSinLigar: [], sinArchivo: true };
    }
    const mes = v.carga.mes;
    const cats = await categorias();
    if (!cats.length) throw new HttpError(409, 'Primero configura las categorías del aporte anual (C1 a C7).');
    const [mercados, meds, medicos, parts, existentes] = await Promise.all([data.list('closeupMercados'), data.list('medicamentos'), data.list('medicos'), data.list('aporteParticipaciones'), data.list('closeupReportes', { mes })]);
    const r = armarReportes({ registros: v.registros, mercados, meds, medicos, parts, existentes, cats });
    const ya = new Map(existentes.map((x) => [x.medicoId, x]));
    for (const w of r.escribir) {
      const e = ya.get(w.medicoId);
      if (e) await data.update('closeupReportes', e.id, { items: w.items, cargadoPor: actor?.id ?? e.cargadoPor ?? null });
      else await data.insert('closeupReportes', { medicoId: w.medicoId, mes, items: w.items, nota: null, cargadoPor: actor?.id ?? null });
    }
    const out = { mes, llenados: r.escribir.length, yaEnviados: r.yaEnviados, sinDatos: r.sinDatos, mercadosSinLigar: r.mercadosSinLigar };
    await audit({ actorId: actor?.id ?? null, action: 'closeup_llenado_archivo', entity: 'closeup', entityId: v.carga.id, after: { mes, llenados: out.llenados, yaEnviados: out.yaEnviados, sinDatos: out.sinDatos } });
    if (avisar) {
      const sl = out.mercadosSinLigar.length ? ` ${out.mercadosSinLigar.length} mercado(s) de FERSUAZ no están ligados a un medicamento del catálogo: lígalos en «Mercados de Close-Up».` : '';
      await notificarRoles(EDITAN, { tipo: 'closeup', titulo: `Close Up de ${mes} listo para revisar`,
        texto: `Se llenó el Close Up de ${out.llenados} médico(s) con el archivo de ${mes}. Quedan guardados sin enviar: revísalos y envíalos.${out.sinDatos ? ` ${out.sinDatos} médico(s) del programa no aparecen en el archivo.` : ''}${sl}`, enlace: `#closeUp?mes=${mes}` });
    }
    return out;
  }
  return { llenar };
}
