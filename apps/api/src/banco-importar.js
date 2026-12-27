/**
 * Carga masiva de cuentas de banco desde Excel (.xlsx, .xls) o CSV, para dependientes o médicos.
 * Primero se revisa (nada se guarda) y después se guardan las filas elegidas. No se guarda el archivo ni una vista
 * previa con números de cuenta: al guardar se vuelve a leer el mismo archivo.
 * Cada cuenta se guarda con banco.guardar / banco.guardarMedico: mismas validaciones y la misma auditoría (sin el
 * número completo) que cuando se registra una por una. Una cuenta que ya existe con otro número solo se reemplaza si
 * se marca a propósito.
 */
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { leerHoja, clave } from './hojas.js';
import { recorrerXls } from './xls-libro.js';
import { BANCOS, BANCOS_MEDICO } from './banco.js';
import { normalizarMatricula } from './medicos.js';
import { buscadorMedicos } from './aportes-importar.js';
import { libroXlsx } from './xlsx.js';

const PUEDEN = ['administrador', 'gerencia', 'finanzas'];
const MAX = 10 * 1024 * 1024;
const MAX_FILAS = 3000;
const COLS = {
  nombre: ['nombre', 'nombre completo', 'dependiente', 'medico', 'doctor', 'nombre y apellido', 'nombres y apellidos'],
  correo: ['correo', 'email', 'e mail', 'correo electronico', 'correo de aviso'],
  identificacion: ['cedula', 'identificacion', 'documento', 'cedula o pasaporte', 'cedula del titular', 'rnc'],
  matricula: ['matricula', 'exequatur', 'exequatur matricula'],
  banco: ['banco', 'entidad', 'banco destino'],
  tipo: ['tipo', 'tipo de cuenta', 'tipo cuenta'],
  numero: ['numero de cuenta', 'cuenta', 'no cuenta', 'no de cuenta', 'numero', 'num cuenta', 'cuenta bancaria', 'nro cuenta', 'nro de cuenta'],
  titular: ['titular', 'nombre del titular', 'titular de la cuenta'],
};
const ALIAS_BANCO = [
  ['apap', ['apap', 'asociacion popular']], ['bhd', ['bhd', 'leon']], ['banreservas', ['reservas', 'banreservas']], ['popular', ['popular']],
  ['scotiabank', ['scotia']], ['santacruz', ['santa cruz']], ['promerica', ['promerica']], ['bdi', ['bdi']], ['caribe', ['caribe']], ['banesco', ['banesco']],
  ['vimenca', ['vimenca']], ['lopezdeharo', ['lopez de haro']], ['lafise', ['lafise']], ['ademi', ['ademi']], ['cibao', ['cibao']], ['lanacional', ['nacional']], ['citibank', ['citi']],
];
/** Texto del banco → su clave («Banco Popular Dominicano» → popular). */
export function bancoDe(texto) {
  const c = clave(texto); if (!c) return null;
  for (const [k, pal] of ALIAS_BANCO) if (pal.some((p) => c.includes(p)) && BANCOS_MEDICO[k]) return k;
  return null;
}
export function tipoDe(texto) { const c = clave(texto); return c.includes('ahorr') ? 'ahorro' : c.includes('corr') ? 'corriente' : null; }

/** Filas con encabezado de un .xlsx, .csv o .xls (primera hoja). */
export function leerArchivo(buf, nombre = '') {
  if (buf.length > 8 && buf.readUInt32LE(0) === 0xe011cfd0) {
    let enc = null; const filas = []; let hoja1 = null;
    recorrerXls(buf, (c, { hoja, num }) => {
      if (hoja1 == null) hoja1 = hoja; if (hoja !== hoja1 || !c.some(Boolean)) return;
      if (!enc) { enc = c.map((x) => clave(x)); return; }
      const o = { _fila: num }; enc.forEach((col, i) => { if (col) o[col] = c[i] ?? ''; }); filas.push(o);
    });
    if (!enc) throw new Error('El archivo está vacío.');
    return { columnas: enc.filter(Boolean), filas };
  }
  return leerHoja(buf, nombre);
}

const valor = (f, campo) => { for (const k of COLS[campo]) if (f[k] != null && String(f[k]).trim()) return String(f[k]).trim(); return ''; };

/**
 * Revisa las filas contra las personas. `para`: 'dependientes' (usuarios dependiente) o 'medicos'.
 * Estado por fila: nueva, igual, cambia (ya tiene otra cuenta), error, sin_persona, varias.
 */
export function revisarFilas(filas, { para, usuarios = [], medicos = [], cuentas = [] }) {
  const out = [];
  const deps = usuarios.filter((u) => u.role === 'dependiente' && u.status !== 'eliminado');
  const porCorreo = new Map(deps.filter((u) => u.email).map((u) => [String(u.email).toLowerCase(), u]));
  const porNombre = new Map(); for (const u of deps) { const k = clave(u.fullName).split(' ').sort().join(' '); porNombre.set(k, porNombre.has(k) ? 'varias' : u); }
  const vivos = medicos.filter((m) => m.estado !== 'inactivo' && !m.fusionadoCon);
  const porMat = new Map(vivos.filter((m) => m.matricula).map((m) => [String(m.matricula), m]));
  const buscar = buscadorMedicos(vivos);
  const cuentaDe = new Map(cuentas.map((c) => [para === 'medicos' ? c.medicoId : c.usuarioId, c]).filter(([k]) => k));
  const vistos = new Map();
  for (const f of filas) {
    const d = { nombre: valor(f, 'nombre'), correo: valor(f, 'correo').toLowerCase(), identificacion: valor(f, 'identificacion').toUpperCase().replace(/[\s.-]/g, ''),
      matricula: valor(f, 'matricula'), bancoTxt: valor(f, 'banco'), tipoTxt: valor(f, 'tipo'), numero: valor(f, 'numero').replace(/[\s-]/g, '').replace(/\.0+$/, ''), titular: valor(f, 'titular') };
    if (!Object.values(d).some(Boolean)) continue;
    const fila = { fila: f._fila, nombre: d.nombre || d.titular || d.correo || d.matricula, numero: d.numero, banco: bancoDe(d.bancoTxt), bancoTexto: d.bancoTxt, tipo: tipoDe(d.tipoTxt),
      titular: d.titular || null, correo: d.correo || null, identificacion: d.identificacion || null, errores: [] };
    if (!fila.banco) fila.errores.push(d.bancoTxt ? `No reconozco el banco «${d.bancoTxt}».` : 'Falta el banco.');
    else if (para === 'dependientes' && !BANCOS[fila.banco]) fila.errores.push('Para dependientes solo BHD, Banco Popular o Banreservas.');
    if (!fila.tipo) fila.errores.push('Falta el tipo de cuenta (ahorro o corriente).');
    if (!/^\d{6,20}$/.test(d.numero)) fila.errores.push('El número de cuenta debe tener solo dígitos (entre 6 y 20).');
    // Persona
    let persona = null; let como = null;
    if (para === 'dependientes') {
      if (d.correo && porCorreo.has(d.correo)) { persona = porCorreo.get(d.correo); como = 'correo'; }
      else if (d.nombre) { const x = porNombre.get(clave(d.nombre).split(' ').sort().join(' ')); if (x === 'varias') fila.estado = 'varias'; else if (x) { persona = x; como = 'nombre'; } }
      if (persona) fila.persona = { id: persona.id, nombre: persona.fullName, correo: persona.email ?? null };
    } else {
      const mat = normalizarMatricula(d.matricula);
      if (mat && porMat.has(mat)) { persona = porMat.get(mat); como = 'matricula'; }
      else if (d.nombre) { const b = buscar(d.nombre); if (b.x && b.como === 'exacto') { persona = b.x; como = 'nombre'; } else if (b.x || b.dudosos) fila.estado = 'varias'; }
      if (persona) fila.persona = { id: persona.id, nombre: persona.nombre, matricula: persona.matricula ?? null };
    }
    fila.como = como;
    if (!persona && !fila.estado) fila.estado = 'sin_persona';
    if (persona) {
      if (vistos.has(persona.id)) fila.errores.push(`La misma persona ya sale en la fila ${vistos.get(persona.id)}.`);
      else vistos.set(persona.id, f._fila);
      const antes = cuentaDe.get(persona.id);
      fila.antes = antes ? { banco: antes.banco, numero: antes.numero } : null;
      if (fila.errores.length) fila.estado = 'error';
      else fila.estado = !antes ? 'nueva' : (antes.numero === d.numero && antes.banco === fila.banco ? 'igual' : 'cambia');
    } else if (fila.errores.length && fila.estado === 'sin_persona') fila.estado = 'sin_persona';
    out.push(fila);
  }
  return out;
}

export function createBancoImportar({ data, users, banco }) {
  const permitir = (a) => { if (!(a?.status === STATUS.ACTIVO && PUEDEN.includes(a.role))) throw new HttpError(403, 'Solo finanzas, la gerencia o la administración cargan cuentas de banco.'); };
  async function revisar(actor, { archivo, nombre, para } = {}) {
    permitir(actor);
    if (!['dependientes', 'medicos'].includes(para)) throw new HttpError(422, 'Elige si las cuentas son de dependientes o de médicos.', { para: 'Elige dependientes o médicos.' });
    const b64 = String(archivo ?? '').replace(/^data:[^,]*,/, '');
    if (!b64) throw new HttpError(422, 'Elige el archivo.', { archivo: 'Elige el archivo (.xlsx, .xls o .csv).' });
    const buf = Buffer.from(b64, 'base64'); if (buf.length > MAX) throw new HttpError(422, 'El archivo pesa más de 10 MB.');
    let hoja; try { hoja = leerArchivo(buf, String(nombre ?? '')); } catch (e) { throw new HttpError(422, e.message || 'No pude leer el archivo.'); }
    if (hoja.filas.length > MAX_FILAS) throw new HttpError(422, `El archivo tiene más de ${MAX_FILAS} filas. Pártelo en varios.`);
    if (!COLS.numero.some((k) => hoja.columnas.includes(k)) || !COLS.banco.some((k) => hoja.columnas.includes(k))) throw new HttpError(422, 'El archivo necesita al menos las columnas «Banco» y «Número de cuenta». Descarga la plantilla para ver el formato.');
    const [usuarios, medicos, cuentas] = await Promise.all([para === 'dependientes' ? users.listUsers() : [], para === 'medicos' ? data.list('medicos') : [], data.list('cuentasBanco')]);
    const filas = revisarFilas(hoja.filas, { para, usuarios, medicos, cuentas });
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    return { para, filas, resumen: { total: filas.length, nuevas: cuenta('nueva'), cambian: cuenta('cambia'), iguales: cuenta('igual'), errores: cuenta('error'), sinPersona: cuenta('sin_persona') + cuenta('varias') } };
  }
  /** Guarda las filas nuevas y, solo si se marcan en `reemplazar`, las que cambian una cuenta existente. */
  async function aplicar(actor, body = {}) {
    const r = await revisar(actor, body);
    const reemplazar = new Set((body.reemplazar ?? []).map(Number));
    const elegidas = body.filas ? new Set(body.filas.map(Number)) : null;
    const res = { guardadas: 0, reemplazadas: 0, omitidas: 0, errores: [] };
    for (const f of r.filas) {
      if (elegidas && !elegidas.has(f.fila)) { res.omitidas++; continue; }
      if (f.estado !== 'nueva' && !(f.estado === 'cambia' && reemplazar.has(f.fila))) { res.omitidas++; continue; }
      const datos = { banco: f.banco, tipo: f.tipo, numero: f.numero, titular: f.titular ?? undefined, correo: f.correo ?? undefined, identificacion: f.identificacion ?? undefined };
      try {
        if (r.para === 'dependientes') await banco.guardar(actor, f.persona.id, datos); else await banco.guardarMedico(actor, f.persona.id, datos);
        if (f.estado === 'cambia') res.reemplazadas++; else res.guardadas++;
      } catch (e) { res.errores.push({ fila: f.fila, nombre: f.nombre, error: e.fields ? Object.values(e.fields).join(' ') : e.message }); }
    }
    return res;
  }
  function plantilla(actor, para) {
    permitir(actor);
    const med = para === 'medicos';
    const cols = med ? ['Matrícula', 'Nombre', 'Banco', 'Tipo de cuenta', 'Número de cuenta', 'Titular', 'Cédula del titular', 'Correo'] : ['Correo', 'Nombre', 'Banco', 'Tipo de cuenta', 'Número de cuenta', 'Titular', 'Cédula del titular'];
    const ej = med ? ['0000000123-45', 'Ana Ejemplo Pérez', 'Banco Popular', 'Ahorro', '123456789', 'Ana Ejemplo Pérez', '00100000001', 'ana@ejemplo.do']
      : ['dependiente@ejemplo.do', 'Luisa Ejemplo', 'Banreservas', 'Ahorro', '987654321', 'Luisa Ejemplo', '00100000002'];
    return libroXlsx([{ nombre: med ? 'Cuentas de médicos' : 'Cuentas de dependientes', columnas: cols.map((t) => ({ titulo: t, ancho: 22 })), filas: [ej.map((x) => `${x}`), ['Ejemplo: borra esta fila y la de arriba']] }]);
  }
  return { revisar, aplicar, plantilla };
}
