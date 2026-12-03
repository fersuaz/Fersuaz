/**
 * Médicos de un centro (establecimiento): verlos con su especialidad y, para la administración y la gerencia,
 * agregarlos a mano o cargarlos desde un Excel (.xlsx, .xls, .csv) o un PDF con texto.
 * Cada médico se guarda en el catálogo con el mismo registro de siempre (sin duplicar) y queda ligado al centro.
 */
import { AuthError as HttpError } from './auth.js';
import { normalizeName } from './validation.js';
import { leerFilas, clave } from './hojas.js';
import { leerXls } from './xls.js';
import { filasPdf } from './desempeno-reportes.js';
import { limpiarNombre, especialidadDe, POR_CONFIRMAR, ESPECIALIDADES } from './medicos.js';

const NO_PERSONA = /\b(cl[ií]nica|centro|hospital|farmacia|laboratorio|policl[ií]nica|unap|instituto|grupo|consultorios|servicios|direcci[oó]n|tel[eé]fono|p[aá]gina|listado|lista|nombre|especialidad|total|fecha)\b/i;
const sinTilde = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const pareceNombre = (t) => { const s = String(t ?? '').trim(); return s.length >= 5 && s.length <= 80 && /^[\p{L} .'-]+$/u.test(s) && s.split(/\s+/).filter((w) => w.length > 1).length >= 2 && !NO_PERSONA.test(s); };

/**
 * Filas de un archivo → [{ nombre, especialidad }]. Con encabezado (Nombre / Médico, Especialidad) usa esas columnas;
 * sin él, cada fila con un nombre de persona y, si aparece, su especialidad.
 */
export function medicosDeFilas(filas) {
  const rows = filas.map((f) => (f.celdas ?? f).map((c) => String(c ?? '').trim()));
  const iEnc = rows.findIndex((r) => r.some((c) => /^(nombre|medico|doctor|doctora)/.test(clave(c))));
  const out = []; const vistos = new Set();
  const poner = (nombreCrudo, espTexto) => {
    const l = limpiarNombre(nombreCrudo);
    const nombre = l.nombre;
    if (!pareceNombre(nombre)) return;
    const especialidad = especialidadDe(espTexto) ?? l.especialidad ?? null;
    const k = sinTilde(nombre); if (vistos.has(k)) return; vistos.add(k);
    out.push({ nombre, especialidad });
  };
  if (iEnc >= 0) {
    const enc = rows[iEnc].map((c) => clave(c));
    const cN = enc.findIndex((c) => /^(nombre|medico|doctor|doctora)/.test(c)); const cE = enc.findIndex((c) => /^especialidad/.test(c));
    for (const r of rows.slice(iEnc + 1)) poner(r[cN], cE >= 0 ? r[cE] : r.filter((_, i) => i !== cN).join(' '));
    return out;
  }
  for (const r of rows) {
    const celdas = r.filter(Boolean); if (!celdas.length) continue;
    // La celda que parece nombre (o la fila entera "Dra. Ana Pérez - Pediatría"); la especialidad, del resto.
    const iNom = celdas.findIndex((c) => pareceNombre(limpiarNombre(c).nombre) && !especialidadDe(c));
    if (iNom >= 0) poner(celdas[iNom], celdas.filter((_, i) => i !== iNom).join(' '));
    else if (celdas.length === 1) poner(celdas[0], celdas[0]);
  }
  return out;
}

/** Lee el archivo según su tipo. */
export function leerArchivoMedicos(buf, nombre = '') {
  const esXlsx = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
  const esPdf = buf.subarray(0, 4).toString('latin1') === '%PDF';
  const esXls = buf.length > 8 && buf.readUInt32LE(0) === 0xe011cfd0;
  if (esPdf) { const f = filasPdf(buf); if (!f.some((x) => x.celdas?.length)) throw new HttpError(422, 'El PDF no tiene texto (parece escaneado). Usa un Excel o un PDF con texto.', { archivo: 'PDF sin texto.' }); return medicosDeFilas(f); }
  if (esXls) return medicosDeFilas(leerXls(buf));
  if (esXlsx || /\.csv$/i.test(nombre)) return medicosDeFilas(leerFilas(buf, esXlsx ? 'medicos.xlsx' : 'medicos.csv'));
  throw new HttpError(422, 'El archivo debe ser Excel (.xlsx, .xls), CSV o PDF.', { archivo: 'Formato no permitido.' });
}

export function createCentroMedicos({ data, medicos, audit = async () => {} }) {
  const activo = (u) => u?.status === 'activo';
  const ven = (u) => activo(u) && ['administrador', 'gerencia', 'supervisor', 'representante'].includes(u.role);
  const editan = (u) => activo(u) && ['administrador', 'gerencia'].includes(u.role);
  const permitir = (ok, m) => { if (!ok) throw new HttpError(403, m); };
  const delCentro = (m, id) => m.establecimientoId === id || (m.lugares ?? []).some((l) => l.establecimientoId === id);

  async function centro(id) {
    const e = await data.get('establecimientos', String(id));
    if (!e || e.estado === 'inactivo') throw new HttpError(404, 'Ese centro no existe.');
    return e;
  }
  async function listar(actor, id) {
    permitir(ven(actor), 'No tienes permiso para ver los médicos de los centros.');
    const e = await centro(id);
    const ms = (await data.list('medicos')).filter((m) => delCentro(m, e.id) && m.estado !== 'inactivo' && m.estado !== 'rechazado')
      .map((m) => ({ id: m.id, nombre: m.nombre, especialidad: m.especialidad ?? POR_CONFIRMAR, estado: m.estado }))
      .sort((a, b) => a.especialidad.localeCompare(b.especialidad, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
    return { centro: { id: e.id, nombre: e.nombre, tipo: e.tipo, provincia: e.provincia, municipio: e.municipio }, items: ms, total: ms.length, puedeEditar: editan(actor), especialidades: ESPECIALIDADES };
  }
  /** Liga un médico ya registrado (de otro lugar) a este centro, sin quitarle los suyos. */
  async function ligar(m, e) {
    if (delCentro(m, e.id)) return false;
    if (!m.establecimientoId) { await data.update('medicos', m.id, { establecimientoId: e.id, centro: e.nombre }); return true; }
    await data.update('medicos', m.id, { lugares: [...(m.lugares ?? []), { establecimientoId: e.id, nombre: e.nombre, tipo: e.tipo, provincia: e.provincia, municipio: e.municipio }] });
    return true;
  }
  /** Agrega médicos (uno o varios): crea los nuevos y liga los que ya existían. */
  async function agregar(actor, id, { filas = [] } = {}) {
    permitir(editan(actor), 'Solo la administración o la gerencia agregan médicos a un centro.');
    const e = await centro(id);
    const lista = (Array.isArray(filas) ? filas : []).slice(0, 500).map((f) => ({ nombre: normalizeName(f?.nombre), especialidad: normalizeName(f?.especialidad) || POR_CONFIRMAR })).filter((f) => f.nombre);
    if (!lista.length) throw new HttpError(422, 'Escribe el nombre del médico.', { nombre: 'Escribe el nombre del médico.' });
    const resumen = { creados: 0, ligados: 0, yaEstaban: 0, errores: [] };
    for (const f of lista) {
      try {
        const r = await medicos.registrar(actor, { nombre: f.nombre, especialidad: f.especialidad, establecimientoId: e.id }, { fuente: 'centro' });
        if (r.accion === 'creado') { resumen.creados++; continue; }
        const m = await data.get('medicos', r.item.id);
        if (await ligar(m, e)) resumen.ligados++; else resumen.yaEstaban++;
      } catch (err) { resumen.errores.push({ nombre: f.nombre, error: err.fields ? Object.values(err.fields).join(' ') : err.message }); }
    }
    await audit({ actorId: actor.id, action: 'centro_medicos_agregados', entity: 'establecimiento', entityId: e.id, after: { creados: resumen.creados, ligados: resumen.ligados, yaEstaban: resumen.yaEstaban, errores: resumen.errores.length } });
    return { ...resumen, ...(await listar(actor, id)) };
  }
  /** Vista previa de un archivo: lo que se encontró y cuáles ya están en el centro. No guarda. */
  async function leer(actor, id, archivo) {
    permitir(editan(actor), 'Solo la administración o la gerencia cargan médicos a un centro.');
    const e = await centro(id);
    const b64 = String(archivo?.base64 ?? ''); if (!b64) throw new HttpError(422, 'Elige el archivo.', { archivo: 'Elige el archivo.' });
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length || buf.length > 6 * 1024 * 1024) throw new HttpError(413, 'El archivo no puede pasar de 6 MB.', { archivo: 'Archivo muy grande o vacío.' });
    const filas = leerArchivoMedicos(buf, String(archivo?.nombre ?? ''));
    if (!filas.length) throw new HttpError(422, 'No encontramos nombres de médicos en el archivo. Usa una columna "Nombre" y otra "Especialidad".', { archivo: 'Sin médicos.' });
    const ya = new Set((await data.list('medicos')).filter((m) => delCentro(m, e.id)).map((m) => sinTilde(m.nombre)));
    return { centro: { id: e.id, nombre: e.nombre }, filas: filas.slice(0, 500).map((f) => ({ ...f, enCentro: ya.has(sinTilde(f.nombre)) })) };
  }
  /** Cuántos médicos tiene cada centro (para proponer la cantidad a visitar en el plan). */
  async function conteos(ids) {
    const ms = (await data.list('medicos')).filter((m) => m.estado !== 'inactivo' && m.estado !== 'rechazado');
    return Object.fromEntries(ids.map((id) => [id, ms.filter((m) => delCentro(m, id)).length]));
  }
  return { listar, agregar, leer, conteos };
}
