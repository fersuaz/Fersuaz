/**
 * Carga del reporte de Close-Up «Médicos Prescriptores por Mercado» (exportado con «Todo el reporte»).
 * Una fila por médico, lugar y mercado. Aquí se agrupa por matrícula, se empareja con los médicos de FERSUAZ.NET
 * y, al aplicar, se guardan las matrículas que faltan. Los centros (Esp1 «INS») quedan como instituciones.
 *
 * Por médico y mercado: la categoría es la mejor (el número más bajo) y el % es la suma de sus lugares.
 * Por lugar se guarda su propio % (sirve para saber qué médico receta en cada institución).
 */
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { gunzipSync } from 'node:zlib';
import { recorrerLibro, clave } from './hojas.js';
import { recorrerXls } from './xls-libro.js';
import { normalizarMatricula } from './medicos.js';
import { buscadorMedicos } from './aportes-importar.js';

const EDITAN = ['administrador', 'gerencia'];
const MAX_ARCHIVO = 60 * 1024 * 1024;
const r4 = (n) => Math.round(n * 10000) / 10000;
const numero = (v) => { const s = String(v ?? '').trim().replace(',', '.'); if (!s || s === '-') return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
/** Matrícula de Close-Up a la forma de FERSUAZ.NET: sin ceros adelante («000060186» → «60186», «0000000502-21» → «502-21»). */
export function matriculaCloseUp(v) {
  let s = String(v ?? '').trim(); if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  s = s.replace(/^-+|-+$/g, '');
  if (/^0*$/.test(s.replace(/-/g, ''))) return null;
  const n = normalizarMatricula(s); return n || null;
}
/** Clave de un domicilio para unir médicos e instituciones del mismo lugar. */
export const claveLugar = (dom, loc) => { const d = clave(dom); return d ? `${d}|${clave(loc)}` : null; };
const MESES = { 1: '01', 2: '02', 3: '03', 4: '04', 5: '05', 6: '06', 7: '07', 8: '08', 9: '09', 10: '10', 11: '11', 12: '12' };

/**
 * Lee las filas del reporte (arrays de celdas, en orden, de una o varias hojas). Cada hoja repite el encabezado.
 * Devuelve { mes, geografia, mercados, registros } con un registro por matrícula.
 */
export function crearLector() {
  const meta = { mes: null, geografia: null, periodo: null };
  const mercados = new Set(); const porMat = new Map();
  let col = null; let previa = null; let filas = 0; let sinMatricula = 0;
  function fila(c) {
    const a = String(c[0] ?? '');
    if (!col) {
      const m = a.match(/^Edici[oó]n:\s*(\d{1,2})\/(\d{4})/i); if (m) meta.mes = `${m[2]}-${MESES[Number(m[1])] ?? '00'}`;
      const g = a.match(/^Geograf[ií]a:\s*(.+)$/i); if (g) meta.geografia = g[1].trim();
      const p = a.match(/^Periodos?:\s*([^-]+)/i); if (p) meta.periodo = p[1].trim();
    }
    if (clave(a) === 'nombre' && c.some((x) => clave(x) === 'matricula')) {
      const k = c.map((x) => clave(x)); const k0 = (previa ?? []).map((x) => clave(x));
      const cat = k.indexOf('categ');
      col = { nombre: 0, mat: k.indexOf('matricula'), esp1: k.indexOf('esp1'), esp2: k.indexOf('esp2'), mercado: k0.indexOf('mercado'), unico: k0.indexOf('medico unico'),
        cat, pct: cat >= 0 ? k.indexOf('ms', cat) : -1, dom: k.indexOf('domicilio'), loc: k.indexOf('localidad'), region: k.indexOf('region') };
      if (col.mat < 0 || col.mercado < 0 || col.cat < 0 || col.pct < 0) throw new HttpError(422, 'El archivo no parece el reporte de Close-Up «Médicos Prescriptores por Mercado». Expórtalo con «Todo el reporte con Drill Actual».');
      return;
    }
    previa = c;
    if (!col || !a || !String(c[col.mercado] ?? '').trim() || clave(c[col.mercado]) === 'mercado') return;
    filas++;
    // Close-Up trae algunos médicos con matrícula 0: se agrupan por nombre y nunca se les pone matrícula.
    const mat = matriculaCloseUp(c[col.mat]); const id = mat ?? `sin:${clave(a)}`;
    if (!mat) sinMatricula++;
    const merc = String(c[col.mercado]).trim(); mercados.add(merc);
    let r = porMat.get(id);
    if (!r) {
      const esp1 = String(c[col.esp1] ?? '').trim();
      r = { id, matricula: mat, matriculaCloseUp: mat ? String(c[col.mat]).replace(/\.0+$/, '') : null, nombre: a.replace(/\s+/g, ' '), esp1, esp2: String(c[col.esp2] ?? '').trim() || null,
        tipo: esp1.toUpperCase() === 'INS' ? 'institucion' : 'medico', lugares: new Map() };
      porMat.set(id, r);
    }
    const u = String((col.unico >= 0 && c[col.unico]) || '').replace(/\.0+$/, '') || `${id}|${c[col.dom] ?? ''}`;
    let l = r.lugares.get(u);
    if (!l) { l = { u, d: col.dom >= 0 ? String(c[col.dom] ?? '').trim() || null : null, l: col.loc >= 0 ? String(c[col.loc] ?? '').trim() || null : null, r: col.region >= 0 ? String(c[col.region] ?? '').trim() || null : null, m: {} }; r.lugares.set(u, l); }
    const cat = numero(c[col.cat]); const pct = numero(c[col.pct]);
    if (cat != null) l.m[merc] = [Math.round(cat), r4(pct ?? 0)];
  }
  function fin() {
    if (!col) throw new HttpError(422, 'No encontré el encabezado del reporte (Nombre, Matrícula, Mercado, Categ, %MS).');
    if (!meta.mes || meta.mes.endsWith('-00')) throw new HttpError(422, 'No encontré la edición del reporte («Edicion: MM/AAAA») en las primeras filas.');
    const registros = [...porMat.values()].map((r) => {
      const lugares = [...r.lugares.values()].map((l) => ({ ...l, k: claveLugar(l.d, l.l) }));
      const mercadosR = {};
      for (const l of lugares) for (const [m, [cat, pct]] of Object.entries(l.m)) {
        const x = mercadosR[m]; mercadosR[m] = x ? [Math.min(x[0], cat), r4(x[1] + pct)] : [cat, pct];
      }
      return { ...r, lugares, mercados: mercadosR, prescribe: Object.keys(mercadosR).length > 0 };
    });
    return { ...meta, filas, sinMatricula, mercados: [...mercados].sort(), registros };
  }
  return { fila, fin };
}

/** Lee el Excel completo (todas las hojas). */
export function leerArchivoCloseUp(buf) {
  const lector = crearLector();
  // .xls (el que exporta Close-Up) o .xlsx.
  const esXls = buf.length > 8 && buf.readUInt32LE(0) === 0xe011cfd0;
  try { (esXls ? recorrerXls : recorrerLibro)(buf, (c) => lector.fila(c)); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(422, e.message || 'No pude leer el Excel.'); }
  return lector.fin();
}

/** Códigos de especialidad de Close-Up → palabras que aparecen en la especialidad de la ficha. Los que no están aquí no se unen solos. */
const ESP_CU = { ALE: ['alerg'], ANE: ['anest'], 'C.P': ['plast'], CIR: ['ciru'], CRD: ['cardio'], DER: ['dermat'], DIA: ['diabet'], EMR: ['emergen'],
  END: ['endocr'], 'G.O': ['gineco', 'obstet'], GER: ['geriat'], GET: ['gastro'], HEM: ['hemat'], INF: ['infect'], 'M.F': ['familiar'], 'M.G': ['general'],
  MEF: ['fisiatr', 'fisica', 'rehabil'], MEI: ['interna', 'internista'], 'N-T': ['neumo'], NCI: ['neurocir'], NEF: ['nefro'], NEU: ['neurol'], NEO: ['neonat'],
  NUT: ['nutri'], ODO: ['odont'], OFT: ['oftalm'], ONC: ['oncol'], ORL: ['otorrino'], PED: ['pediat'], PRO: ['procto', 'coloproct'], PSQ: ['psiquiat'],
  RAD: ['radiol'], REU: ['reumat'], 'T.I': ['intensiv'], 'T.O': ['trauma', 'ortop'], URO: ['urol'], MAX: ['maxilo'] };
const sinDato = (v) => { const c = clave(v); return !c || c === 'por confirmar'; };
/** Especialidad: 'igual', 'distinta' o null si falta el dato o el código de Close-Up no tiene equivalencia. */
export function compararEspecialidad(codigo, especialidad) {
  const pal = ESP_CU[String(codigo ?? '').toUpperCase()];
  if (!pal || sinDato(especialidad)) return null;
  return pal.some((x) => clave(especialidad).includes(x)) ? 'igual' : 'distinta';
}
export const mismaEspecialidad = (codigo, especialidad) => compararEspecialidad(codigo, especialidad) === 'igual';
const lugarClave = (s) => clave(s).replace(/^distrito nacional$/, 'santo domingo').replace(/^santo domingo de guzman$/, 'santo domingo');
/** El médico de Close-Up atiende en la provincia o el municipio de la ficha (o al revés). */
export function compararLugar(r, m) {
  const fichas = [m.provincia, m.municipio].map(lugarClave).filter((x) => x && x !== 'por confirmar');
  const locs = (r.lugares ?? []).map((l) => lugarClave(l.l)).filter(Boolean);
  if (!fichas.length || !locs.length) return null;
  return fichas.some((f) => locs.some((l) => l.includes(f) || f.includes(l))) ? 'igual' : 'distinto';
}
export const mismoLugar = (r, m) => compararLugar(r, m) === 'igual';
/**
 * Regla para unir por nombre (aprobada 27 dic. 2026): especialidad y lugar (provincia o municipio) distintos → no se une
 * y no se pregunta; nombre igual sin nada distinto → se une; nombre parecido → se une solo si ambos coinciden;
 * lo demás (una cosa coincide y otra no, o falta el dato) → por revisar.
 */
export function decidirUnion(r, m, { exacto }) {
  const e = compararEspecialidad(r.esp1, m.especialidad); const l = compararLugar(r, m);
  const distintos = [e === 'distinta', l === 'distinto'].filter(Boolean).length;
  const iguales = [e === 'igual', l === 'igual'].filter(Boolean).length;
  if (distintos === 2) return { decision: 'distinto' };
  if (exacto && distintos === 0) return { decision: 'unir' };
  if (!exacto && iguales === 2) return { decision: 'unir' };
  const txt = [e === 'igual' ? 'misma especialidad' : e === 'distinta' ? 'otra especialidad' : 'sin especialidad para comparar',
    l === 'igual' ? 'mismo lugar' : l === 'distinto' ? 'otro lugar' : 'sin lugar para comparar'].join(', ');
  return { decision: 'revisar', motivo: `${exacto ? 'Mismo nombre' : 'Nombre parecido'}: ${txt}.` };
}

/**
 * Empareja cada médico de Close-Up con su ficha: 1) por matrícula, 2) por nombre con las mismas palabras (si la ficha
 * no tiene otra matrícula), 3) nombres parecidos o varias fichas posibles quedan como «dudosos» para que la gestión elija.
 * Una ficha no se une a dos matrículas: si dos coinciden por nombre con la misma, ambas pasan a dudosos.
 */
export function emparejar(registros, medicos) {
  const vivos = medicos.filter((m) => m.estado !== 'inactivo' && !m.fusionadoCon);
  const porMat = new Map(vivos.filter((m) => m.matricula).map((m) => [String(m.matricula), m]));
  const buscar = buscadorMedicos(vivos);
  const out = new Map();
  for (const r of registros) {
    if (r.tipo !== 'medico') continue;
    const k = r.id ?? r.matricula;
    const m = r.matricula ? porMat.get(r.matricula) : null;
    if (m) { out.set(k, { medicoId: m.id, como: 'matricula' }); continue; }
    const b = buscar(r.nombre);
    const conflicto = (x) => x.matricula && r.matricula && String(x.matricula) !== r.matricula;
    if (b.x) {
      const d = decidirUnion(r, b.x, { exacto: b.como === 'exacto' });
      if (d.decision === 'distinto') out.set(k, { medicoId: null, como: 'distinto' });
      else if (conflicto(b.x)) out.set(k, { medicoId: null, como: 'dudoso', candidatos: [b.x.id], motivo: 'La ficha ya tiene otra matrícula.' });
      else if (d.decision === 'unir') out.set(k, { medicoId: b.x.id, como: b.como === 'exacto' ? 'nombre' : 'parecido' });
      else out.set(k, { medicoId: null, como: 'dudoso', candidatos: [b.x.id], motivo: d.motivo });
    } else if (b.dudosos) {
      // Varias fichas posibles: se descartan las que son de otra especialidad y otro lugar.
      const quedan = b.dudosos.filter((x) => decidirUnion(r, x, { exacto: false }).decision !== 'distinto');
      if (!quedan.length) out.set(k, { medicoId: null, como: 'distinto' });
      else out.set(k, { medicoId: null, como: 'dudoso', candidatos: quedan.slice(0, 5).map((x) => x.id), motivo: quedan.length > 1 ? 'Hay varias fichas con ese nombre.' : decidirUnion(r, quedan[0], { exacto: false }).motivo });
    } else out.set(k, { medicoId: null, como: 'no_encontrado' });
  }
  const usos = new Map();
  for (const [mat, e] of out) if (e.como === 'nombre' || e.como === 'parecido') usos.set(e.medicoId, [...(usos.get(e.medicoId) ?? []), mat]);
  for (const [id, mats] of usos) if (mats.length > 1) for (const mat of mats) out.set(mat, { medicoId: null, como: 'dudoso', candidatos: [id], motivo: 'Dos matrículas de Close-Up apuntan a la misma ficha.' });
  return out;
}

/**
 * Junta registros de varias cargas del mismo mes (regiones). Un mismo médico o institución queda una vez: sus lugares
 * se unen por «Medico Unico» (el que trae domicilio gana) y la categoría y el % por mercado se recalculan.
 */
export function juntarRegistros(listas) {
  if (listas.length === 1) return listas[0];
  const out = new Map();
  for (const regs of listas) for (const r of regs) {
    const id = r.id ?? r.matricula; const x = out.get(id);
    if (!x) { out.set(id, { ...r, lugares: [...(r.lugares ?? [])] }); continue; }
    const porU = new Map(x.lugares.map((l) => [l.u, l]));
    for (const l of r.lugares ?? []) { const y = porU.get(l.u); if (!y || (!y.k && l.k)) porU.set(l.u, l); }
    x.lugares = [...porU.values()]; x.medicoId = x.medicoId ?? r.medicoId;
  }
  for (const x of out.values()) {
    const m = {};
    for (const l of x.lugares) for (const [merc, [cat, pct]] of Object.entries(l.m ?? {})) m[merc] = m[merc] ? [Math.min(m[merc][0], cat), r4(m[merc][1] + pct)] : [cat, pct];
    x.mercados = m; x.prescribe = Object.keys(m).length > 0;
  }
  return [...out.values()];
}

/**
 * Los archivos de Close-Up traen la Ñ como "#" ("PI#A", "MU#OZ"). Entre dos letras, "#" es siempre Ñ: se arregla al
 * mostrar (28/12/2026). Los datos guardados no cambian.
 */
export const arreglarEnie = (t) => (typeof t === 'string' && t.includes('#') ? t.replace(/(?<=\p{L})#(?=\p{L})/gu, (m, i, x) => (x[i - 1] === x[i - 1].toLowerCase() && x[i + 1] === x[i + 1].toLowerCase() ? 'ñ' : 'Ñ')) : t);
const conEnie = (v) => (Array.isArray(v) ? v.map(conEnie) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, conEnie(x)])) : arreglarEnie(v));

export function createCloseUpCarga({ data, audit = async () => {} }) {
  const activo = (u) => u?.status === STATUS.ACTIVO;
  const permitir = (ok, m) => { if (!ok) throw new HttpError(403, m); };
  const cache = new Map();

  async function datosDe(cargaId) {
    const [d] = await data.list('closeupDatos', { cargaId });
    return d?.datos ?? null;
  }
  /**
   * Lo vigente: las cargas aplicadas del último mes, una por región (Santo Domingo y Santiago se suman; el país
   * completo también). Se junta en memoria y se guarda mientras no cambie ninguna carga.
   */
  async function vigente() {
    const cs = await data.list('closeupCargas', { estado: 'aplicada' });
    const mes = cs.map((c) => c.mes).sort().at(-1); if (!mes) return null;
    const del = cs.filter((c) => c.mes === mes).sort((a, b) => String(a.aplicadaAt).localeCompare(String(b.aplicadaAt)));
    const llave = del.map((c) => `${c.id}:${c.aplicadaAt}`).join('|');
    if (cache.has(llave)) return cache.get(llave);
    const docs = (await Promise.all(del.map((c) => datosDe(c.id)))).filter(Boolean);
    if (!docs.length) return null;
    const v = { carga: { ...del.at(-1), geografia: [...new Set(del.map((c) => c.geografia).filter(Boolean))].join(' + ') || null }, registros: conEnie(juntarRegistros(docs.map((d) => d.registros))) };
    cache.clear(); cache.set(llave, v); return v;
  }

  /**
   * Listas de la vista previa. Cada médico lleva `deAporte` si su ficha (o una posible) está en un aporte abierto, y
   * `aportes` resume a los médicos de aportes: encontrados, por revisar y los que Close-Up no trae (por nombre ni matrícula).
   * Ya aplicada, «encontrados» son los que quedaron unidos.
   */
  function listas(registros, enlaces, medicos, parts = [], aplicada = false) {
    const TXT = { anual: 'Aporte anual', mensual: 'Aporte mensual', rango: 'Aporte por rango' };
    const vivos = new Set(medicos.filter((m) => m.estado !== 'inactivo' && !m.fusionadoCon).map((m) => m.id));
    const tipos = new Map();
    for (const p of parts) if (p.estadoManual !== 'cerrado' && p.estadoManual !== 'cancelado' && vivos.has(p.medicoId)) tipos.set(p.medicoId, [...new Set([...(tipos.get(p.medicoId) ?? []), TXT[p.tipo] ?? p.tipo])]);
    const nom = new Map(medicos.map((m) => [m.id, { id: m.id, nombre: m.nombre, matricula: m.matricula ?? null, provincia: m.provincia ?? null, especialidad: m.especialidad ?? null, aporte: tipos.get(m.id)?.join(', ') ?? null }]));
    const fila = (r) => ({ id: r.id ?? r.matricula, matricula: r.matricula, matriculaCloseUp: r.matriculaCloseUp, nombre: r.nombre, esp: r.esp1, lugar: r.lugares.find((l) => l.l)?.l ?? null, prescribe: r.prescribe });
    const L = { porMatricula: [], porNombre: [], dudosos: [], noEncontrados: [] };
    const encontrados = new Set(); const posibles = new Set();
    for (const r of registros) {
      const e = enlaces[r.id ?? r.matricula]; if (!e) continue;
      if (e.como === 'matricula' || e.como === 'nombre' || e.como === 'parecido') {
        const medico = nom.get(e.medicoId);
        L[e.como === 'matricula' ? 'porMatricula' : 'porNombre'].push({ ...fila(r), medico, deAporte: tipos.has(e.medicoId), parecido: e.como === 'parecido' });
        if (!aplicada) encontrados.add(e.medicoId);
      } else if (e.como === 'dudoso') {
        const candidatos = (e.candidatos ?? []).map((id) => nom.get(id)).filter(Boolean);
        L.dudosos.push({ ...fila(r), motivo: e.motivo, candidatos, deAporte: candidatos.some((c) => tipos.has(c.id)) });
        for (const c of candidatos) posibles.add(c.id);
      } else L.noEncontrados.push({ ...fila(r), ...(e.como === 'distinto' ? { distinto: true } : {}) });
      if (aplicada && r.medicoId) encontrados.add(r.medicoId);
    }
    for (const k of Object.keys(L)) L[k].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const deAporte = [...tipos.keys()];
    const sinEncontrar = deAporte.filter((id) => !encontrados.has(id) && (aplicada || !posibles.has(id))).map((id) => nom.get(id)).filter(Boolean).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    L.aportes = { total: deAporte.length, encontrados: deAporte.filter((id) => encontrados.has(id)).length,
      porRevisar: aplicada ? 0 : deAporte.filter((id) => !encontrados.has(id) && posibles.has(id)).length, sinEncontrar };
    return L;
  }

  /** Lee el archivo, empareja y guarda una vista previa (no cambia ninguna ficha todavía). */
  async function cargar(actor, { archivo, nombre, comprimido } = {}) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'Solo la administración o la gerencia cargan Close-Up.');
    const b64 = String(archivo ?? '').replace(/^data:[^,]*,/, '');
    if (!b64) throw new HttpError(422, 'Elige el archivo de Close-Up.', { archivo: 'Elige el archivo (.xls o .xlsx).' });
    // El navegador lo manda comprimido (gzip): un .xls de 35 MB viaja en unos 7 MB.
    let buf = Buffer.from(b64, 'base64');
    if (comprimido === 'gzip') { try { buf = gunzipSync(buf, { maxOutputLength: MAX_ARCHIVO + 1 }); } catch { throw new HttpError(422, 'El archivo pesa más de 60 MB o llegó dañado.'); } }
    if (buf.length > MAX_ARCHIVO) throw new HttpError(422, 'El archivo pesa más de 60 MB.');
    const leido = leerArchivoCloseUp(buf);
    if (!leido.registros.length) throw new HttpError(422, 'El archivo no trae médicos.');
    const medicos = await data.list('medicos');
    const enlaces = Object.fromEntries(emparejar(leido.registros, medicos));
    const cuenta = (como) => Object.values(enlaces).filter((e) => e.como === como).length;
    const resumen = { filas: leido.filas, sinMatricula: leido.sinMatricula, matriculas: leido.registros.length,
      medicos: leido.registros.filter((r) => r.tipo === 'medico').length, instituciones: leido.registros.filter((r) => r.tipo === 'institucion').length,
      prescriben: leido.registros.filter((r) => r.tipo === 'medico' && r.prescribe).length, medicosSinMatricula: leido.registros.filter((r) => r.tipo === 'medico' && !r.matricula).length,
      porMatricula: cuenta('matricula'), porNombre: cuenta('nombre') + cuenta('parecido'), parecidos: cuenta('parecido'), dudosos: cuenta('dudoso'), noEncontrados: cuenta('no_encontrado') + cuenta('distinto'), distintos: cuenta('distinto'), mercados: leido.mercados };
    // Una vista previa anterior del mismo mes y región se reemplaza (nunca se toca una carga aplicada).
    for (const v of (await data.list('closeupCargas', { mes: leido.mes, estado: 'vista_previa' })).filter((x) => (x.geografia ?? '') === (leido.geografia ?? ''))) {
      for (const d of await data.list('closeupDatos', { cargaId: v.id })) await data.remove('closeupDatos', d.id);
      await data.update('closeupCargas', v.id, { estado: 'descartada' });
    }
    const carga = await data.insert('closeupCargas', { mes: leido.mes, geografia: leido.geografia, periodo: leido.periodo, archivo: String(nombre ?? '').slice(0, 160) || null, estado: 'vista_previa', resumen, cargadoPor: actor.id });
    await data.insert('closeupDatos', { cargaId: carga.id, datos: { registros: leido.registros, enlaces } });
    await audit({ actorId: actor.id, action: 'closeup_archivo_cargado', entity: 'closeup', entityId: carga.id, after: { mes: leido.mes, matriculas: resumen.matriculas } });
    return { carga, listas: listas(leido.registros, enlaces, medicos, await data.list('aporteParticipaciones')) };
  }

  async function ver(actor, id) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'No tienes permiso para ver esta carga.');
    const carga = await data.get('closeupCargas', String(id)); if (!carga) throw new HttpError(404, 'La carga no existe.');
    const d = await datosDe(carga.id); if (!d) throw new HttpError(410, 'Los datos de esta carga ya no están.');
    const [medicos, parts] = await Promise.all([data.list('medicos'), data.list('aporteParticipaciones')]);
    return { carga, listas: listas(d.registros, d.enlaces, medicos, parts, carga.estado === 'aplicada' || carga.estado === 'reemplazada') };
  }

  async function historial(actor) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'No tienes permiso.');
    const cs = (await data.list('closeupCargas')).filter((c) => c.estado !== 'descartada').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return { items: cs.slice(0, 24) };
  }

  /**
   * Aplica una vista previa: une los médicos encontrados y los dudosos que la gestión eligió, y pone la matrícula en
   * las fichas que no la tienen. Nunca cambia una matrícula que ya existe. La carga anterior del mismo mes queda reemplazada.
   */
  async function aplicar(actor, id, { decisiones = {} } = {}) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'Solo la administración o la gerencia aplican Close-Up.');
    const carga = await data.get('closeupCargas', String(id)); if (!carga) throw new HttpError(404, 'La carga no existe.');
    if (carga.estado !== 'vista_previa') throw new HttpError(409, 'Esta carga ya se aplicó o se descartó.');
    const [doc] = await data.list('closeupDatos', { cargaId: carga.id }); if (!doc) throw new HttpError(410, 'Los datos de esta carga ya no están.');
    const { registros, enlaces } = doc.datos;
    const medicos = await data.list('medicos'); const porId = new Map(medicos.map((m) => [m.id, m]));
    const usadas = new Map(medicos.filter((m) => m.matricula && m.estado !== 'inactivo').map((m) => [String(m.matricula), m.id]));
    const final = {}; let nuevas = 0; const omitidas = [];
    for (const r of registros) {
      if (r.tipo !== 'medico') continue;
      const k = r.id ?? r.matricula; const e = enlaces[k] ?? {};
      let medicoId = e.como === 'matricula' || e.como === 'nombre' || e.como === 'parecido' ? e.medicoId : null;
      if (e.como === 'dudoso' && decisiones[k]) {
        const elegido = String(decisiones[k]);
        if ((e.candidatos ?? []).includes(elegido)) medicoId = elegido;
      }
      if (decisiones[k] === 'ninguno') medicoId = null;
      if (!medicoId || !porId.has(medicoId)) continue;
      const m = porId.get(medicoId);
      if (r.matricula) {
        const ocupada = usadas.get(r.matricula);
        if (ocupada && ocupada !== m.id) { omitidas.push({ id: k, matricula: r.matricula, nombre: r.nombre, motivo: 'La matrícula ya la tiene otra ficha.' }); continue; }
        if (m.matricula && String(m.matricula) !== r.matricula) { omitidas.push({ id: k, matricula: r.matricula, nombre: r.nombre, motivo: 'La ficha ya tiene otra matrícula.' }); continue; }
      }
      final[k] = m.id;
      if (r.matricula && !m.matricula) { await data.update('medicos', m.id, { matricula: r.matricula }); m.matricula = r.matricula; usadas.set(r.matricula, m.id); nuevas++; }
    }
    for (const r of registros) { const k = r.id ?? r.matricula; if (final[k]) r.medicoId = final[k]; else delete r.medicoId; }
    await data.update('closeupDatos', doc.id, { datos: { registros, enlaces } });
    // Reemplaza solo la carga aplicada del mismo mes y la misma región (otra región del mes se suma).
    for (const v of await data.list('closeupCargas', { mes: carga.mes, estado: 'aplicada' })) if ((v.geografia ?? '') === (carga.geografia ?? '')) await data.update('closeupCargas', v.id, { estado: 'reemplazada' });
    const resumen = { ...carga.resumen, unidos: Object.keys(final).length, matriculasNuevas: nuevas, omitidas: omitidas.length };
    const out = await data.update('closeupCargas', carga.id, { estado: 'aplicada', aplicadaPor: actor.id, aplicadaAt: new Date().toISOString(), resumen });
    cache.clear();
    await audit({ actorId: actor.id, action: 'closeup_archivo_aplicado', entity: 'closeup', entityId: carga.id, after: { mes: carga.mes, unidos: resumen.unidos, matriculasNuevas: nuevas } });
    return { carga: out, omitidas };
  }

  return { cargar, ver, historial, aplicar, vigente };
}
