// Plan de ruta mensual por representante (prompt maestro, módulos de rutas y viáticos).
// Cada día tiene dos tandas (mañana y tarde) con su provincia y municipio. Se importa del Excel de rutas
// ("EL SUR - OCTUBRE": DIA | RUTA/ITINERARIO, con "SEMANA N") o se arma a mano. Los feriados se marcan:
// si ese día no se trabaja, su ruta pasa al siguiente día de trabajo para no dejar de visitar a nadie.
// Costos por día: km por carretera (mapas), combustible (precio vigente y rendimiento del vehículo), comida
// (perfil de viático) y hotel cuando el día termina a más de 150 km de la residencia. Salario aparte: no entra.
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { DIVISION, PROVINCIAS } from './datos/division-territorial.js';
import { ALIAS_MUN, municipioOficial, dentroDeZona } from './territorio.js';
import { calcularCombustible } from './calculos.js';
import { elegirHotel, precioFinal } from './hoteles.js';
import { guardarAdjunto } from './adjuntos.js';
import { hoyRD } from './periodos.js';
import { normalizeName } from './validation.js';

export const KM_HOTEL = 150;

/** Presupuesto de mantenimiento que rige en un mes: el asignado ese mes o, si no hay, el último asignado antes. */
export function mantenimientoVigente(filas, mes) {
  return (filas ?? []).filter((x) => x.mes <= mes).sort((a, b) => (a.mes < b.mes ? 1 : -1))[0] ?? null;
}

/**
 * Km del día por tramo, desde los tramos del mapa (salida → 1.ª parada, entre paradas, última parada → casa):
 * salida (desde la casa o el hotel de la noche anterior), entre la mañana y la tarde (y extras), y regreso.
 * Si duerme fuera, no hay regreso: termina en el hotel de ese municipio. salida + entre + regreso = km del día.
 */
export function tramosDelDia(tramos, { desdeHotel = null, duerme = false, hotel = null } = {}) {
  const km = (t) => Math.round((Number(t?.km) || 0) * 100) / 100;
  const xs = Array.isArray(tramos) ? tramos : [];
  if (!xs.length) return null;
  const entre = xs.slice(1, -1).reduce((s, t) => s + km(t), 0);
  return { desde: desdeHotel ? 'hotel' : 'casa', desdeMunicipio: desdeHotel, salida: km(xs[0]), entre: Math.round(entre * 100) / 100,
    regreso: duerme ? null : xs.length > 1 ? km(xs.at(-1)) : 0, hotel: duerme ? hotel : null };
}
/** Comida de un día sin dormir fuera: solo almuerzo. Si el perfil tiene su almuerzo desglosado, se usa ese. */
export const ALMUERZO_DEFECTO = 500;
export const HORARIO_DEFECTO = { am: { desde: '08:00', hasta: '12:30' }, pm: { desde: '14:00', hasta: '18:00' } };
/** Feriados oficiales (Ministerio de Trabajo, Ley 139-97): el día libre, ya trasladado. Editables en el sistema. */
export const FERIADOS_OFICIALES = [
  ['2026-01-01', 'Año Nuevo'], ['2026-01-05', 'Día de los Santos Reyes'], ['2026-01-21', 'Nuestra Señora de la Altagracia'], ['2026-01-26', 'Día de Duarte'],
  ['2026-02-27', 'Independencia Nacional'], ['2026-04-03', 'Viernes Santo'], ['2026-05-04', 'Día del Trabajo'], ['2026-06-04', 'Corpus Christi'],
  ['2026-08-16', 'Día de la Restauración'], ['2026-09-24', 'Nuestra Señora de las Mercedes'], ['2026-11-09', 'Día de la Constitución'], ['2026-12-25', 'Navidad'],
  ['2027-01-01', 'Año Nuevo'], ['2027-01-04', 'Día de los Santos Reyes'], ['2027-01-21', 'Nuestra Señora de la Altagracia'], ['2027-01-25', 'Día de Duarte'],
  ['2027-02-27', 'Independencia Nacional'], ['2027-03-26', 'Viernes Santo'], ['2027-05-01', 'Día del Trabajo'], ['2027-05-27', 'Corpus Christi'],
  ['2027-08-16', 'Día de la Restauración'], ['2027-09-24', 'Nuestra Señora de las Mercedes'], ['2027-11-06', 'Día de la Constitución'], ['2027-12-25', 'Navidad'],
].map(([fecha, nombre]) => ({ fecha, nombre }));

const sin = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const diaSemana = (f) => new Date(`${f}T12:00:00Z`).getUTCDay();

// Municipios por nombre sin tildes (y los alias de cabeceras: "Barahona", "San Juan", "Higüey"…).
const MUNI = new Map();
for (const p of PROVINCIAS) for (const m of DIVISION[p] ?? []) { const k = sin(m); MUNI.set(k, [...(MUNI.get(k) ?? []), { provincia: p, municipio: m }]); }
for (const [k, m] of Object.entries(ALIAS_MUN)) { const p = PROVINCIAS.find((x) => (DIVISION[x] ?? []).includes(m)); if (p && !MUNI.has(sin(k))) MUNI.set(sin(k), [{ provincia: p, municipio: m }]); }

/** "SUR CORTO- SAN CRISTOBAL" → { texto: "San Cristobal", nota: "Sur corto" } */
function limpiarParte(t) {
  let s = String(t ?? '').replace(/\s+/g, ' ').trim();
  let nota = null;
  const guion = s.match(/^(.*?)\s*-\s*(.+)$/);
  if (guion && !MUNI.has(sin(s))) { nota = guion[1].trim(); s = guion[2].trim(); }
  const bonito = (x) => x.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/(?!^)\b(De|La|Las|Los|Del|El)\b/g, (w) => w.toLowerCase());
  return { texto: bonito(s), nota: nota ? bonito(nota) : null };
}

/**
 * Busca un lugar del Excel: municipio oficial, alias, o un sector conocido (alias aprendidos o del catálogo).
 * Devuelve { provincia, municipio, lugar } o { provincia: null, municipio: null, lugar } si no se encontró.
 */
export function ubicar(texto, sectores = new Map()) {
  // Abreviaturas comunes: "V. Tapia" → Villa Tapia, "Sto. Dgo." → Santo Domingo, "S. F. de Macorís"…
  const k = sin(texto).replace(/^v /, 'villa ').replace(/^sto /, 'santo ').replace(/ dgo$/, ' domingo').replace(/^s f /, 'san francisco ').replace(/^sn /, 'san ');
  if (!k) return null;
  const m = MUNI.get(k);
  if (m?.length === 1) return { ...m[0], lugar: null };
  const s = sectores.get(k);
  if (s) return { provincia: s.provincia, municipio: s.municipio, lugar: texto };
  const prov = PROVINCIAS.find((p) => sin(p) === k);
  if (prov && DIVISION[prov]?.length === 1) return { provincia: prov, municipio: DIVISION[prov][0], lugar: null };
  return { provincia: null, municipio: null, lugar: texto };
}

/** Cuántos días del archivo caen en su día de la semana si el mes es de ese año. */
function fechasDe(rows, mes, y) {
  let pendiente = null; let ultimo = null; let primero = true; let coinciden = 0; let total = 0;
  for (const r of rows) {
    const dia = DIAS[sin(r[0])];
    if (dia != null) { pendiente = dia; continue; }
    if (pendiente != null && /^\d{1,2}$/.test(r[0] ?? '')) {
      const n = Number(r[0]); let mm = mes; let yy = y;
      // Antes de ver un día ≤ 20, los días altos son del mes anterior; si el número baja después, es el mes siguiente.
      if (primero && n > 20) { mm = mes - 1; if (!mm) { mm = 12; yy -= 1; } } else if (ultimo && n < ultimo) { mm = mes + 1; if (mm > 12) { mm = 1; yy += 1; } }
      total++; if (diaSemana(iso(yy, mm, n)) === pendiente) coinciden++;
      if (n <= 20) primero = false;
      if (!primero) ultimo = n; pendiente = null;
    }
  }
  return { coinciden, total };
}

/**
 * Lee las filas del Excel de rutas. `filas`: arreglo de arreglos de texto (celdas).
 * Encuentra el título "ZONA - MES", las semanas ("SEMANA N") y cada día (nombre en la columna A, ruta en la B,
 * número del día en la fila siguiente). "A / B" = mañana en A, tarde en B; una sola = todo el día.
 */
export function leerPlanRuta(filas, { anio, sectores, mesDefecto = null } = {}) {
  const crudas = filas.map((f) => (Array.isArray(f) ? f : f?.celdas ?? []).flatMap((c) => String(c ?? '').split('\t')).map((c) => c.trim()));
  // Columnas: las que dicen DIA y RUTA/ITINERARIO en el encabezado; si no hay encabezado, A y B.
  let colDia = 0; let colRuta = 1;
  for (const r of crudas.slice(0, 15)) {
    const d = r.findIndex((c) => /^dias?$/.test(sin(c))); const ru = r.findIndex((c) => /ruta|itinerario/.test(sin(c)));
    if (d >= 0 && ru >= 0) { colDia = d; colRuta = ru; break; }
  }
  const rows = crudas.map((r) => [r[colDia] ?? '', r[colRuta] ?? '', ...r]);
  let zona = null; let mes = null; const avisos = [];
  for (const r of crudas.slice(0, 8)) {
    const t = r.find((c) => / - /.test(c) && MESES.some((m) => sin(c).includes(m)));
    if (t) { const [z, mm] = t.split(/\s+-\s+/); zona = limpiarParte(z).texto; mes = MESES.findIndex((m) => sin(mm).includes(m)) + 1; break; }
  }
  // El archivo es el cronograma del representante (una plantilla por semanas): el mes del título es opcional.
  const porDefecto = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(mesDefecto ?? '')) ? mesDefecto : hoyRD(new Date()).slice(0, 7);
  // Con el mes elegido ("rige desde"), el archivo es plantilla: el mes del título y los números de día no mandan.
  const plantilla = Boolean(mesDefecto) && /^\d{4}-(0[1-9]|1[0-2])$/.test(String(mesDefecto));
  const sinMes = !mes || plantilla;
  if (sinMes) mes = Number(porDefecto.slice(5, 7));
  const diaDe = (c) => { const m = sin(c).match(/^(lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?: (\d{1,2}))?$/); return m ? { dow: DIAS[m[1]], n: m[2] ? Number(m[2]) : null } : null; };
  const conNumero = !plantilla && rows.some((r, i) => { const d = diaDe(r[0]); return d && (d.n != null || /^\d{1,2}$/.test(rows[i + 1]?.[0] ?? '')); });
  // El año: el que se pida, el del mes elegido o aquel en que los días de la semana coinciden con las fechas del archivo.
  const hoyY = Number(hoyRD(new Date()).slice(0, 4));
  const candidatos = anio ? [Number(anio)] : sinMes || !conNumero ? [Number(porDefecto.slice(0, 4))] : [hoyY, hoyY - 1, hoyY + 1, hoyY - 2];
  let mejor = null;
  for (const y of candidatos) { const r = fechasDe(rows, mes, y); if (!mejor || r.coinciden > mejor.coinciden) mejor = { ...r, y }; }
  const y = mejor.y;
  const inicioCiclo = new Date(`${cicloDe(iso(y, mes, 1).slice(0, 7)).inicio}T00:00:00Z`);
  const dias = []; let semana = 0; let pendiente = null; let ultimo = null; let antesDelUno = true;
  const agregar = (dow, rutaTxt, n) => {
    let fecha;
    if (n != null) {
      // Primera semana con días altos (29, 30): son del mes anterior. Si el número baja después, pasó al mes siguiente.
      let mm = mes; let yy = y;
      if (antesDelUno && n > 20) { mm = mes - 1; if (!mm) { mm = 12; yy -= 1; } }
      else if (ultimo && n < ultimo.n) { mm = mes + 1; if (mm > 12) { mm = 1; yy += 1; } }
      if (n <= 20) antesDelUno = false;
      fecha = iso(yy, mm, n);
      if (diaSemana(fecha) !== dow) avisos.push(`Algunos días del archivo no caen en su día de la semana en ${y}: revisa el año o usa la ruta para otro mes.`);
      if (!antesDelUno) ultimo = { n, mm };
    } else {
      // Sin número de día: la fecha sale de la semana y el día (semana 1 = la primera semana de trabajo del mes).
      fecha = new Date(inicioCiclo.getTime() + (((semana || 1) - 1) * 7 + ((dow || 7) - 1)) * 86400000).toISOString().slice(0, 10);
    }
    const partes = String(rutaTxt ?? '').split('/').map(limpiarParte).filter((p) => p.texto);
    if (!partes.length) avisos.push(`${fecha}: sin ruta.`);
    const [a, b] = [partes[0], partes[1] ?? partes[0]];
    const tanda = (p) => (p ? { ...ubicar(p.texto, sectores), texto: p.texto, nota: p.nota } : null);
    dias.push({ fecha, semana: semana || 1, dow, am: tanda(a), pm: tanda(b), extra: partes.slice(2).map(tanda) });
  };
  const soltar = () => { if (pendiente) agregar(pendiente.dow, pendiente.ruta, null); pendiente = null; };
  let dowPrev = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const s = r.slice(2).map(sin).join(' ').match(/semana (\d+)/);
    if (s) { soltar(); semana = Number(s[1]); dowPrev = null; continue; }
    const d = diaDe(r[0]);
    if (d) {
      soltar();
      // Sin título "SEMANA N": si vuelve un día que ya pasó (otro lunes), empieza la semana siguiente.
      if (dowPrev != null && d.dow <= dowPrev) semana = (semana || 1) + 1;
      dowPrev = d.dow;
      if (d.n != null && conNumero) agregar(d.dow, r[1], d.n);
      else pendiente = { dow: d.dow, ruta: r[1] ?? '' };
      continue;
    }
    if (pendiente && conNumero && /^\d{1,2}$/.test(r[0] ?? '')) {
      const ruta = [pendiente.ruta, r[1] ?? ''].filter(Boolean).join(' ').trim();
      const p0 = pendiente; pendiente = null; agregar(p0.dow, ruta, Number(r[0]));
    }
  }
  soltar();
  if (!dias.length) throw new HttpError(422, 'No encontré días en el archivo. Cada día va con su nombre (LUNES…) y la ruta, y el número del día en la fila de abajo.');
  const mesPlan = iso(y, mes, 1).slice(0, 7);
  const faltan = new Map();
  for (const d of dias) for (const t of [d.am, d.pm, ...d.extra]) if (t && !t.municipio) faltan.set(t.texto, (faltan.get(t.texto) ?? 0) + 1);
  for (const [t, n] of faltan) avisos.push(`"${t}" (${n} tanda(s)) no es un municipio de la lista oficial: elige a qué municipio pertenece una vez y el sistema lo recordará.`);
  const anioDetectado = !anio && !sinMes && conNumero && mejor.coinciden === mejor.total ? y : null;
  return { zona, mes: mesPlan, dias, avisos: [...new Set(avisos)], anio: y, anioDetectado, coinciden: mejor.coinciden, total: mejor.total };
}

const DIA = 86400000;
const isoD = (d) => d.toISOString().slice(0, 10);
const lunesUno = (mes) => {
  const [y, m] = mes.split('-').map(Number);
  const uno = new Date(Date.UTC(y, m - 1, 1)); const dow1 = uno.getUTCDay() || 7;
  // Si el 1 cae sábado o domingo, la semana 1 empieza el lunes siguiente (su primer día de trabajo).
  return dow1 >= 6 ? new Date(uno.getTime() + (8 - dow1) * DIA) : new Date(uno.getTime() - (dow1 - 1) * DIA);
};
export const mesSiguiente = (mes, n = 1) => { const [y, m] = mes.split('-').map(Number); return isoD(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7); };
/**
 * Ciclo de un mes: desde el lunes de su semana 1 hasta el día antes de la semana 1 del mes siguiente.
 * Así cada día pertenece a un solo mes (como en el archivo: octubre empieza el lunes 29 de septiembre).
 */
export function cicloDe(mes) {
  const inicio = lunesUno(mes); const sig = lunesUno(mesSiguiente(mes));
  return { inicio: isoD(inicio), fin: isoD(new Date(sig.getTime() - DIA)), semanas: Math.round((sig - inicio) / (7 * DIA)) };
}
/**
 * La plantilla en un mes: cada día va a la misma semana y al mismo día de la semana. Si el mes tiene más
 * semanas que la plantilla, la semana que falta repite desde la semana 1 (marcada `repiteDe`).
 */
/**
 * Una semana tiene un solo lunes, un solo martes… Si en la plantilla una semana repite un día (archivo sin
 * títulos "SEMANA N"), a partir del día repetido empieza la semana siguiente. Respeta el orden original.
 */
export function normalizarSemanas(dias) {
  const out = []; let extra = 0; let semAnt = null; let dowAnt = null;
  for (const d of dias) {
    const dow = d.dow ?? diaSemana(d.fecha);
    const sem = Number(d.semana) || 1;
    if (sem !== semAnt) { semAnt = sem; dowAnt = null; }
    if (dowAnt != null && dow <= dowAnt) extra += 1;
    dowAnt = dow;
    out.push({ ...d, dow, semana: sem + extra });
  }
  // Si nada se repetía, se queda igual.
  return out;
}
export function moverAMes(dias, mes) {
  const { inicio, fin, semanas } = cicloDe(mes);
  const base = new Date(`${inicio}T00:00:00Z`).getTime();
  const conDow = normalizarSemanas(dias);
  const maxT = Math.max(0, ...conDow.map((d) => d.semana));
  if (!maxT) return [];
  const out = [];
  for (let w = 1; w <= semanas; w++) {
    const src = conDow.some((d) => d.semana === w) ? w : ((w - 1) % maxT) + 1;
    for (const d of conDow.filter((x) => x.semana === src)) {
      const fecha = isoD(new Date(base + ((w - 1) * 7 + ((d.dow || 7) - 1)) * DIA));
      if (fecha < inicio || fecha > fin) continue;
      out.push({ ...d, fecha, semana: w, repiteDe: src !== w ? src : null });
    }
  }
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha));
}
/** De los días de un mes a la plantilla: semana, día de la semana y la ruta; sin fechas. */
export function aPlantilla(dias) {
  return dias.filter((d) => !d.repiteDe).map((d) => {
    const { fecha, feriado, seTrabaja, trabajaFeriado, movidas, movidoDe, costo, repiteDe, ...resto } = d;
    return { ...resto, dow: d.dow ?? diaSemana(fecha) };
  });
}

/**
 * Marca los feriados y pasa la ruta de los que no se trabajan al siguiente día de trabajo.
 * `arrastre`: tandas de un feriado del final del mes anterior que no tuvo día después; van al primer día de trabajo.
 */
export function aplicarFeriados(dias, feriados, { arrastre = [] } = {}) {
  const F = new Map(feriados.map((f) => [f.fecha, f.nombre]));
  const out = [...dias].sort((a, b) => a.fecha.localeCompare(b.fecha)).map((d) => {
    const nombre = F.get(d.fecha) ?? null;
    // Un feriado no se trabaja salvo que el administrador diga lo contrario; un día normal siempre se trabaja.
    return { ...d, feriado: nombre, seTrabaja: nombre ? d.trabajaFeriado === true : true, trabajaFeriado: nombre ? d.trabajaFeriado === true : null, movidas: [], movidoDe: [] };
  });
  const avisos = []; const sobran = [];
  if (arrastre.length) {
    const j = out.findIndex((y) => y.seTrabaja);
    if (j >= 0) { out[j].movidas.push(...arrastre); out[j].movidoDe = [...new Set(arrastre.map((t) => t.deFeriado))]; }
  }
  for (let i = 0; i < out.length; i++) {
    if (out[i].seTrabaja) continue;
    const llevar = [out[i].am, out[i].pm, ...(out[i].extra ?? [])].filter((t) => t?.municipio || t?.texto).map((t) => ({ ...t, deFeriado: out[i].fecha }));
    const j = out.findIndex((y, k) => k > i && y.seTrabaja);
    if (j < 0) { sobran.push(...llevar); continue; }
    out[j].movidas.push(...llevar);
    out[j].movidoDe = [...new Set([...out[j].movidoDe, out[i].fecha])];
  }
  return { dias: out, avisos, sobran };
}

/**
 * Costo de cada día y del mes. `base`: { almuerzo, desayuno, cena, comidaNoche, rendimiento, precioDe(fecha),
 * hotelDe(prov, mun), esDentro(prov, mun), usaReembolso, reembolsoPorKm }. Los km vienen en cada día (mapa o a mano).
 * Comida: sin dormir fuera, solo almuerzo. Durmiendo fuera: desayuno (salvo que el hotel calificado lo incluya),
 * almuerzo y cena.
 */
export function costearPlan(dias, base) {
  const porProv = new Map(); const porMun = new Map(); const avisos = [];
  const sumar = (m, k, v) => { const x = m.get(k) ?? { km: 0, combustible: 0, comida: 0, hotel: 0, tandas: 0, dias: new Set(), noches: 0, provincia: v.provincia, nombre: v.nombre }; for (const c of ['km', 'combustible', 'comida', 'hotel', 'tandas', 'noches']) x[c] += v[c] ?? 0; if (v.fecha) x.dias.add(v.fecha); m.set(k, x); };
  const out = dias.map((d) => {
    if (!d.seTrabaja) return { ...d, costo: null };
    const tandas = [d.am, d.pm, ...(d.extra ?? []), ...(d.movidas ?? [])].filter((t) => t?.municipio);
    const km = d.km == null ? null : Number(d.km);
    let combustible = null;
    if (km != null && base.usaReembolso) combustible = r2(km * base.reembolsoPorKm);
    else if (km != null && base.rendimiento) { const p = base.precioDe(d.fecha); if (p) combustible = calcularCombustible({ kilometros: km, rendimientoKmGalon: base.rendimiento, precioGalon: p }).costo; }
    const fuera = tandas.some((t) => !base.esDentro(t.provincia, t.municipio));
    let hotel = 0; let hotelNombre = null; let h = null;
    if (d.duermeFuera) {
      const fin = d.pm?.municipio ? d.pm : tandas.at(-1);
      h = fin ? base.hotelDe(fin.provincia, fin.municipio) : null;
      if (h) { hotel = h.precio; hotelNombre = h.nombre; } else { hotel = null; avisos.push(`${d.fecha}: no hay hotel registrado con precio en ${fin?.municipio ?? 'esa zona'}. Regístralo en Hoteles.`); }
    }
    // Comida: sin noche fuera, solo almuerzo; con noche fuera, desayuno (si el hotel no lo da), almuerzo y cena.
    let comida = null; let comidas = null;
    if (!d.duermeFuera) { comida = base.almuerzo ?? null; comidas = { almuerzo: comida }; }
    else if (base.desayuno != null && base.cena != null) {
      const desayuno = h?.desayunoIncluido ? 0 : base.desayuno;
      comida = r2(desayuno + base.almuerzo + base.cena); comidas = { desayuno, almuerzo: base.almuerzo, cena: base.cena, desayunoEnHotel: Boolean(h?.desayunoIncluido) };
    } else if (base.comidaNoche != null) {
      const rebaja = h?.desayunoIncluido ? Number(h.valorDesayuno) || 0 : 0;
      if (h?.desayunoIncluido && !rebaja) avisos.push(`${h.nombre} incluye desayuno, pero no se sabe cuánto rebajar: pon desayuno, almuerzo y cena en el perfil de viático o el valor del desayuno en el hotel.`);
      comida = r2(base.comidaNoche - rebaja); comidas = { diaCompleto: base.comidaNoche, desayunoEnHotel: Boolean(h?.desayunoIncluido), rebaja };
    }
    const total = [combustible, comida, hotel].every((v) => v != null) ? r2(combustible + comida + hotel) : null;
    // Reparto por municipio: km y combustible se reparten entre las tandas del día; la comida del día va completa
    // al primer municipio (el de la mañana) y el hotel al municipio donde se duerme.
    const n = tandas.length || 1;
    for (const [k, t] of tandas.entries()) {
      const parte = { km: (km ?? 0) / n, combustible: (combustible ?? 0) / n, comida: k === 0 ? comida ?? 0 : 0, hotel: 0, tandas: 1, fecha: d.fecha, provincia: t.provincia, nombre: t.municipio };
      sumar(porMun, `${t.provincia}|${t.municipio}`, parte); sumar(porProv, t.provincia, { ...parte, nombre: t.provincia });
    }
    if (d.duermeFuera && hotel) { const fin = d.pm?.municipio ? d.pm : tandas.at(-1); sumar(porMun, `${fin.provincia}|${fin.municipio}`, { hotel, noches: 1, provincia: fin.provincia, nombre: fin.municipio }); sumar(porProv, fin.provincia, { hotel, noches: 1, nombre: fin.provincia }); }
    return { ...d, costo: { km, combustible, comida, comidas, hotel, hotelNombre, total, fuera } };
  });
  const trabajados = out.filter((d) => d.seTrabaja);
  const suma = (k) => r2(trabajados.reduce((s, d) => s + (d.costo?.[k] ?? 0), 0));
  const lista = (m) => [...m.values()].map((x) => ({ nombre: x.nombre, provincia: x.provincia, km: r2(x.km), combustible: r2(x.combustible), comida: r2(x.comida), hotel: r2(x.hotel), noches: x.noches, tandas: x.tandas, dias: x.dias.size, total: r2(x.combustible + x.comida + x.hotel) })).sort((a, b) => b.total - a.total);
  if (trabajados.some((d) => d.km == null)) avisos.push(`${trabajados.filter((d) => d.km == null).length} día(s) sin km: escríbelos o calcula la ruta en el mapa.`);
  if (base.rendimiento == null && !base.usaReembolso) avisos.push('Falta el rendimiento del vehículo en el perfil de viático: no se puede calcular el combustible.');
  if (out.some((d) => d.seTrabaja && d.duermeFuera && d.costo?.comida == null)) avisos.push('Falta la comida de los días que duerme fuera: pon desayuno, almuerzo y cena en el perfil de viático.');
  return {
    dias: out,
    totales: { km: suma('km'), combustible: suma('combustible'), comida: suma('comida'), hotel: suma('hotel'), noches: trabajados.filter((d) => d.duermeFuera).length, diasTrabajo: trabajados.length, feriados: out.filter((d) => d.feriado).length, total: r2(suma('combustible') + suma('comida') + suma('hotel')) },
    porProvincia: lista(porProv), porMunicipio: lista(porMun), avisos: [...new Set(avisos)],
  };
}

export function createPlanRuta({ data, users, files, audit = async () => {}, notificar = null, mapas = null, viaticos, config, setConfig, now = () => new Date() }) {
  const activo = (u) => u?.status === STATUS.ACTIVO;
  const esAdmin = (u) => activo(u) && u.role === 'administrador';
  const ven = (u) => activo(u) && ['administrador', 'gerencia', 'supervisor', 'finanzas'].includes(u.role);
  const permitir = (ok, msg = 'No tienes permiso para esta acción.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (e, msg = 'Revisa los campos marcados.') => { throw new HttpError(422, msg, e); };

  async function feriados() { const v = await config('feriados'); return Array.isArray(v?.items) ? v.items : FERIADOS_OFICIALES; }
  async function guardarFeriados(actor, items) {
    permitir(esAdmin(actor), 'Solo el administrador cambia los feriados.');
    const xs = (Array.isArray(items) ? items : []).map((f) => ({ fecha: String(f?.fecha ?? ''), nombre: normalizeName(f?.nombre).slice(0, 80) }));
    if (xs.some((f) => !/^\d{4}-\d{2}-\d{2}$/.test(f.fecha) || !f.nombre)) invalido({ feriados: 'Cada feriado lleva fecha y nombre.' });
    await setConfig(actor, 'feriados', { items: xs.sort((a, b) => a.fecha.localeCompare(b.fecha)) });
    return feriados();
  }
  /** Sectores conocidos: los que el administrador ya ubicó, y los del catálogo de farmacias y establecimientos. */
  async function sectores() {
    const m = new Map();
    const aprendidos = (await config('aliasRuta'))?.items ?? {};
    const contar = new Map();
    for (const col of ['farmacias', 'establecimientos']) for (const x of await data.list(col)) {
      const k = sin(x.sector); if (!k || !x.provincia || !x.municipio) continue;
      const c = contar.get(k) ?? new Map(); const kk = `${x.provincia}|${x.municipio}`; c.set(kk, (c.get(kk) ?? 0) + 1); contar.set(k, c);
    }
    for (const [k, c] of contar) { const [top] = [...c].sort((a, b) => b[1] - a[1]); const [provincia, municipio] = top[0].split('|'); m.set(k, { provincia, municipio }); }
    for (const [k, v] of Object.entries(aprendidos)) m.set(k, v);
    return m;
  }
  async function aprender(actor, dias) {
    const actual = (await config('aliasRuta'))?.items ?? {}; let cambio = false;
    for (const d of dias) for (const t of [d.am, d.pm, ...(d.extra ?? [])]) {
      if (!t?.texto || !t.municipio) continue;
      const k = sin(t.texto); if (MUNI.has(k)) continue;
      if (actual[k]?.municipio !== t.municipio) { actual[k] = { provincia: t.provincia, municipio: t.municipio }; cambio = true; }
    }
    if (cambio) await setConfig(actor, 'aliasRuta', { items: actual });
  }

  async function repDe(id) {
    const u = await users.findUserById(String(id ?? ''));
    if (!u || u.role !== 'representante') throw new HttpError(404, 'El representante no existe.');
    return u;
  }
  async function fotoDe(userId) { return (await data.list('fotosPerfil', { usuarioId: userId }))[0]?.adjunto ?? null; }

  /** Lo que hace falta para costear: perfil de viático, precios, hoteles y su zona. */
  async function baseCostos(repId) {
    const perfil = (await data.list('perfiles', { representanteId: repId }))[0] ?? null;
    const hoteles = await data.list('hoteles');
    const zona = (await data.list('zonas', { representanteId: repId }))[0] ?? null;
    const v = perfil?.vehiculo ?? {};
    const tipo = v.combustible === 'hibrido' ? v.combustibleHibrido : v.combustible;
    const precios = (await data.list('precios')).filter((p) => p.combustible === tipo).sort((a, b) => a.vigenteDesde.localeCompare(b.vigenteDesde));
    const desg = perfil?.comidaDesglose ? r2(perfil.comidaDesglose.desayuno + perfil.comidaDesglose.almuerzo + perfil.comidaDesglose.cena) : null;
    const cd = perfil?.comidaDesglose ?? null;
    const almuerzo = Number(cd?.almuerzo) > 0 ? Number(cd.almuerzo) : ALMUERZO_DEFECTO;
    const conDesglose = cd && (Number(cd.desayuno) > 0 || Number(cd.cena) > 0);
    const comidaNoche = desg ?? perfil?.publico?.comidaFuera ?? perfil?.tarifaAlimentacion ?? null;
    return {
      perfil, residencia: perfil?.residencia ?? null, zona, vehiculo: v, tipoCombustible: tipo ?? null, precios,
      rendimiento: v.propiedad === 'ninguno' ? null : v.rendimiento ?? null,
      usaReembolso: v.propiedad === 'propio' && perfil?.reembolsoPorKm != null, reembolsoPorKm: perfil?.reembolsoPorKm ?? null,
      almuerzo, desayuno: conDesglose ? Number(cd.desayuno) || 0 : null, cena: conDesglose ? Number(cd.cena) || 0 : null, comidaNoche: conDesglose ? null : comidaNoche,
      precioDe: (fecha) => { let p = null; for (const x of precios) if (x.vigenteDesde <= fecha) p = x.precioGalon; return p ?? precios[0]?.precioGalon ?? null; },
      // Solo hoteles calificados (cumplen los requisitos) y con precio confirmado.
      hotelDe: (prov, mun) => { const e = elegirHotel(hoteles, prov, mun); return e ? { precio: precioFinal(e.hotel), nombre: e.hotel.nombre, desayunoIncluido: e.hotel.desayunoIncluido === true, valorDesayuno: e.hotel.valorDesayuno ?? null } : null; },
      esDentro: (prov, mun) => (zona?.provincias?.length ? dentroDeZona(zona, prov, mun) : prov === perfil?.residencia?.provincia),
    };
  }

  /** Km por carretera de cada día con el mapa: sale de la residencia (o del hotel de la noche anterior). */
  async function calcularKm(dias, base) {
    if (!mapas?.activo || !base.residencia) return dias;
    let desde = base.residencia;
    const out = [];
    for (let i = 0; i < dias.length; i++) {
      const d = dias[i];
      if (!d.seTrabaja) { out.push(d); continue; }
      const paradas = [d.am, d.pm, ...(d.extra ?? []), ...(d.movidas ?? [])].filter((t) => t?.municipio)
        .filter((t, k, xs) => xs.findIndex((y) => y.municipio === t.municipio && y.provincia === t.provincia) === k)
        .map((t) => ({ municipio: t.municipio, provincia: t.provincia, lugar: t.lugar ?? null }));
      const clave = JSON.stringify([desde.municipio ?? desde.lat, paradas.map((p) => p.municipio)]);
      if (!paradas.length || (d.kmManual && d.km != null) || (d.kmClave === clave && d.km != null && d.tramosKm)) { out.push(d); desde = d.duermeFuera ? paradas.at(-1) ?? base.residencia : base.residencia; continue; }
      try {
        const r = await mapas.ruta(desde, paradas, { regresar: true });
        const vuelta = r.tramos.at(-1)?.km ?? 0;
        const siguiente = dias.slice(i + 1).find((y) => y.seTrabaja);
        const mismaSemana = siguiente && siguiente.semana === d.semana;
        const duerme = d.duermeFueraManual != null ? d.duermeFueraManual : Boolean(mismaSemana && vuelta > KM_HOTEL);
        const tramosKm = tramosDelDia(r.tramos, { desdeHotel: desde !== base.residencia ? desde.municipio ?? null : null, duerme, hotel: duerme ? paradas.at(-1).municipio : null });
        out.push({ ...d, km: r2(duerme ? r.km - vuelta : r.km), kmFuente: 'mapa', kmClave: clave, duermeFuera: duerme, vueltaKm: vuelta, tramosKm });
        desde = duerme ? paradas.at(-1) : base.residencia;
      } catch { out.push({ ...d }); desde = base.residencia; }
    }
    return out;
  }

  /** Lugares de una tanda: centro, horario dentro de la tanda y cuántos médicos visita en cada uno. */
  function paradasDe(xs) {
    if (!Array.isArray(xs)) return [];
    const hhmm = (x) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x ?? '')) ? String(x) : null);
    return xs.slice(0, 8).map((p) => {
      const nombre = normalizeName(p?.nombre).slice(0, 100);
      if (!nombre) return null;
      const desde = hhmm(p.desde); const hasta = hhmm(p.hasta);
      if (desde && hasta && hasta <= desde) invalido({ dias: `${nombre}: la hora de salida debe ser después de la de llegada.` });
      const n = p.medicos === '' || p.medicos == null ? null : Math.round(Number(p.medicos));
      if (n != null && (!Number.isFinite(n) || n < 0 || n > 200)) invalido({ dias: `${nombre}: los médicos deben estar entre 0 y 200.` });
      return { establecimientoId: /^[0-9a-f-]{36}$/i.test(String(p.establecimientoId ?? '')) ? String(p.establecimientoId) : null, nombre, tipo: normalizeName(p.tipo).slice(0, 40) || null, desde, hasta, medicos: n };
    }).filter(Boolean).sort((a, b) => String(a.desde ?? '99').localeCompare(String(b.desde ?? '99')));
  }
  function validarDias(dias, mes) {
    if (!Array.isArray(dias) || !dias.length) invalido({ dias: 'El plan no tiene días.' });
    if (dias.length > 31) invalido({ dias: 'Máximo 31 días.' });
    const tanda = (t) => (t ? { provincia: PROVINCIAS.includes(t.provincia) ? t.provincia : null, municipio: t.provincia && t.municipio ? municipioOficial(t.provincia, t.municipio) : null, lugar: normalizeName(t.lugar).slice(0, 80) || null, texto: normalizeName(t.texto).slice(0, 80) || null, nota: normalizeName(t.nota).slice(0, 80) || null, paradas: paradasDe(t.paradas) } : null);
    const vistos = new Set();
    return dias.map((d) => {
      const fecha = String(d.fecha ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || vistos.has(fecha)) invalido({ dias: `Fecha no válida o repetida: ${fecha}.` });
      vistos.add(fecha);
      const km = d.km === '' || d.km == null ? null : Number(d.km);
      if (km != null && (!Number.isFinite(km) || km < 0 || km > 2000)) invalido({ dias: `${fecha}: los km deben estar entre 0 y 2,000.` });
      return { fecha, semana: Math.max(1, Math.min(6, Number(d.semana) || 1)), am: tanda(d.am), pm: tanda(d.pm), extra: (d.extra ?? []).map(tanda).filter(Boolean).slice(0, 4),
        seTrabaja: d.seTrabaja !== false, trabajaFeriado: d.trabajaFeriado === true, km, kmManual: d.kmManual === true, kmClave: d.kmClave ?? null, kmFuente: d.kmFuente ?? (km != null ? 'manual' : null),
        duermeFuera: d.duermeFuera === true, duermeFueraManual: d.duermeFueraManual === true || d.duermeFueraManual === false ? d.duermeFueraManual : null, nota: normalizeName(d.nota).slice(0, 200) || null };
    }).sort((a, b) => a.fecha.localeCompare(b.fecha));
  }
  function validarHorario(h) {
    const hhmm = (x, def) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x ?? '')) ? x : def);
    return { am: { desde: hhmm(h?.am?.desde, HORARIO_DEFECTO.am.desde), hasta: hhmm(h?.am?.hasta, HORARIO_DEFECTO.am.hasta) }, pm: { desde: hhmm(h?.pm?.desde, HORARIO_DEFECTO.pm.desde), hasta: hhmm(h?.pm?.hasta, HORARIO_DEFECTO.pm.hasta) } };
  }

  // ------------------------------------------------------------ versiones: la plantilla que rige cada mes
  const mesOk = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m ?? ''));
  /** Versión que rige en un mes: la de mes de inicio más reciente que no pasa de ese mes. */
  async function versionPara(repId, mes, { soloAprobada = false } = {}) {
    const xs = (await data.list('planesRuta', { representanteId: repId })).filter((p) => p.mes <= mes && (!soloAprobada || p.estado === 'aprobado'));
    return xs.sort((a, b) => b.mes.localeCompare(a.mes))[0] ?? null;
  }
  /** Tandas de feriados del final del mes anterior que no tuvieron día de trabajo después (pasan a este mes). */
  async function arrastreDe(repId, mes, F) {
    const prev = mesSiguiente(mes, -1);
    const v = await versionPara(repId, prev); if (!v) return [];
    const dias = moverAMes(v.dias, prev).map((d) => ({ ...d, trabajaFeriado: v.ajustes?.[d.fecha]?.trabajaFeriado === true }));
    return aplicarFeriados(dias, F).sobran;
  }
  /** Los días del mes desde la plantilla: fechas, feriados (y su traslado), km guardados y costos. */
  async function materializar(p, mes, { conMapa = false } = {}) {
    const base = await baseCostos(p.representanteId);
    const F = await feriados();
    const dias = moverAMes(p.dias, mes).map((d) => ({ ...d, trabajaFeriado: p.ajustes?.[d.fecha]?.trabajaFeriado === true }));
    const f = aplicarFeriados(dias, F, { arrastre: await arrastreDe(p.representanteId, mes, F) });
    const avisos = [...f.avisos];
    if (f.sobran.length) avisos.push(`La ruta del feriado del ${f.sobran[0].deFeriado} pasa al primer día de trabajo del mes siguiente.`);
    const maxT = Math.max(0, ...p.dias.map((d) => d.semana)); const { semanas } = cicloDe(mes);
    if (maxT > semanas) avisos.push(`Este mes tiene ${semanas} semanas: la semana ${maxT} de la plantilla no cabe.`);
    if (maxT && maxT < semanas) avisos.push(`Este mes tiene ${semanas} semanas: la semana ${semanas} repite la semana ${((semanas - 1) % maxT) + 1}.`);
    const conKm = conMapa ? await calcularKm(f.dias, base) : f.dias;
    const c = costearPlan(conKm, base);
    // Mantenimiento del vehículo (cambio de aceite): el último presupuesto asignado hasta este mes se repite cada mes
    // hasta que la gestión lo cambie (0 lo quita desde ese mes). Va en su propia línea y se suma al total.
    const mant = mantenimientoVigente(await data.list('planMantenimiento', { representanteId: p.representanteId }), mes);
    const mantenimiento = mant ? Number(mant.monto) || 0 : 0;
    c.totales = { ...c.totales, mantenimiento, mantenimientoNota: mantenimiento ? mant?.nota ?? null : null, mantenimientoDesde: mantenimiento ? mant.mes : null, total: Math.round((c.totales.total + mantenimiento) * 100) / 100 };
    if (!base.perfil) c.avisos.unshift('El representante no tiene perfil de viático (vehículo, residencia, comida): los costos quedan pendientes.');
    if (!mapas?.activo) c.avisos.push('El mapa no está conectado: escribe los km de cada día.');
    return { dias: c.dias, costos: { totales: c.totales, porProvincia: c.porProvincia, porMunicipio: c.porMunicipio, avisos: [...avisos, ...c.avisos] } };
  }
  /** Planes guardados antes de los km por tramo: se completan una vez con el mapa, sin cambiar los km ya guardados. */
  const sinTramos = (d) => !d.repiteDe && d.km != null && !d.kmManual && !d.tramosKm && (d.am?.municipio || d.pm?.municipio);
  async function completarTramos(p) {
    const m = await materializar(p, p.mes, { conMapa: true });
    const porDia = new Map(m.dias.filter((d) => !d.repiteDe && d.tramosKm).map((d) => [`${d.semana}|${d.dow}`, d]));
    let cambia = false;
    const dias = p.dias.map((d) => {
      const x = porDia.get(`${d.semana}|${d.dow}`);
      if (!x || d.tramosKm || d.km == null) return d;
      const t = x.tramosKm; const suma = t.salida + t.entre + (t.regreso ?? 0);
      if (Math.abs(suma - Number(d.km)) > 1 || Boolean(x.duermeFuera) !== Boolean(d.duermeFuera)) return d; // la ruta cambió: se recalcula al guardar
      cambia = true; return { ...d, tramosKm: t };
    });
    if (!cambia) return p;
    return data.update('planesRuta', p.id, { dias });
  }
  async function vista(p, mes) {
    const m = mesOk(mes) && mes >= p.mes ? mes : p.mes;
    if (mapas?.activo && p.dias.some(sinTramos)) { try { p = await completarTramos(p); } catch { /* sin mapa ahora: se muestra el total del día */ } }
    const { dias, costos } = await materializar(p, m);
    const rep = await users.findUserById(p.representanteId);
    const provincias = [...new Set(dias.flatMap((d) => [d.am, d.pm, ...(d.extra ?? [])]).filter((t) => t?.provincia).map((t) => t.provincia))];
    const versiones = (await data.list('planesRuta', { representanteId: p.representanteId })).map((x) => ({ id: x.id, desde: x.mes, estado: x.estado })).sort((a, b) => a.desde.localeCompare(b.desde));
    // Cómo se calcula (para la ficha): vehículo, precio del galón del mes y tarifas de comida. Sin datos de salario.
    const b = await baseCostos(p.representanteId);
    const v = b.vehiculo ?? {};
    const precioMes = b.precioDe(`${m}-15`);
    const calculo = {
      residencia: b.residencia ? { municipio: b.residencia.municipio ?? null, provincia: b.residencia.provincia ?? null } : null,
      vehiculo: v.propiedad ? { propiedad: v.propiedad, marca: v.marca ?? null, modelo: v.modelo ?? null, anio: v.anio ?? null, combustible: b.tipoCombustible, rendimiento: v.propiedad === 'ninguno' ? null : v.rendimiento ?? null } : null,
      precioGalon: precioMes ?? null, preciosDelMes: [...new Set(b.precios.filter((x) => x.vigenteDesde.slice(0, 7) === m).map((x) => x.precioGalon))].length > 1,
      reembolsoPorKm: b.usaReembolso ? b.reembolsoPorKm : null,
      comida: { almuerzo: b.almuerzo ?? null, desayuno: b.desayuno, cena: b.cena, diaCompleto: b.comidaNoche },
      kmHotel: KM_HOTEL,
    };
    return { ...p, mes: m, vigenteDesde: p.mes, ciclo: cicloDe(m), dias, costos, versiones, calculo,
      representante: rep ? { id: rep.id, nombre: rep.fullName, posicion: rep.position ?? null, foto: (await fotoDe(rep.id))?.clave ?? null } : null, provincias };
  }
  /** Guarda la plantilla desde un mes: si ya rige una versión desde ese mes se cambia; si no, nace una nueva desde ahí. */
  async function guardarVersion(actor, rep, mes, { dias, ajustes, zona, horario, fuente }) {
    const vigente = await versionPara(rep.id, mes);
    const previo = vigente?.mes === mes ? vigente : null;
    // Km y noches fuera con el mapa, sobre las fechas de este mes; quedan en la plantilla.
    const tmp = { representanteId: rep.id, mes, dias, ajustes };
    const m = await materializar(tmp, mes, { conMapa: Boolean(mapas?.activo) });
    const porDia = new Map(m.dias.filter((d) => !d.repiteDe).map((d) => [`${d.semana}|${d.dow}`, d]));
    const plantilla = dias.map((d) => { const x = porDia.get(`${d.semana}|${d.dow}`); return x ? { ...d, km: x.km ?? d.km ?? null, kmFuente: x.kmFuente ?? d.kmFuente ?? null, kmClave: x.kmClave ?? d.kmClave ?? null, duermeFuera: Boolean(x.duermeFuera), vueltaKm: x.vueltaKm ?? null, tramosKm: x.tramosKm ?? null } : d; });
    const datos = { representanteId: rep.id, mes, zona, horario, dias: plantilla, ajustes, costos: m.costos, fuente };
    const out = previo ? await data.update('planesRuta', previo.id, datos) : await data.insert('planesRuta', { ...datos, estado: 'borrador', creadoPor: actor.id });
    return { out, previo, vigente };
  }

  async function importar(actor, { representanteId, archivo, filas, anio, paraMes, guardar = false } = {}) {
    permitir(esAdmin(actor), 'Solo el administrador crea el plan de ruta.');
    const rep = await repDe(representanteId);
    let rows = filas;
    if (!rows && archivo?.base64) {
      const { leerFilas } = await import('./hojas.js');
      try { rows = leerFilas(Buffer.from(String(archivo.base64), 'base64'), String(archivo.nombre ?? '')); } catch (e) { invalido({ archivo: e.message }, e.message); }
    }
    if (!Array.isArray(rows)) invalido({ archivo: 'Elige el archivo del plan.' });
    const leido = leerPlanRuta(rows, { anio, sectores: await sectores(), mesDefecto: mesOk(paraMes) ? paraMes : null });
    // El título "NOMBRE DEL REPRESENTANTE - MES" no es una zona: no se guarda como tal.
    const palabras = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const zw = palabras(leido.zona); const nw = new Set(palabras(rep.fullName ?? rep.nombre));
    if (zw.length >= 2 && zw.every((w) => nw.has(w))) leido.zona = null;
    // El archivo es la plantilla: rige desde el mes elegido (o el del archivo) y se repite cada mes.
    const desde = mesOk(paraMes) ? paraMes : leido.mes;
    const dias = aPlantilla(leido.dias);
    const vigente = await versionPara(rep.id, desde);
    const existe = vigente?.mes === desde ? vigente : null;
    const ajustes = {};
    const tmp = { representanteId: rep.id, mes: desde, zona: leido.zona, horario: vigente?.horario ?? HORARIO_DEFECTO, dias, ajustes, estado: existe?.estado ?? 'borrador', id: existe?.id ?? null, fuente: 'excel' };
    if (!guardar) {
      const v = await vista(tmp, desde);
      v.costos.avisos = [...leido.avisos.filter((a) => !a.startsWith('Algunos días') || desde === leido.mes), ...v.costos.avisos];
      return { vistaPrevia: true, existe: Boolean(existe), reemplazaDesde: vigente && !existe ? vigente.mes : null, archivo: { mes: leido.mes, anio: leido.anio, anioDetectado: leido.anioDetectado, dias: leido.dias.length }, plan: v };
    }
    const { out } = await guardarVersion(actor, rep, desde, { dias, ajustes, zona: leido.zona, horario: tmp.horario, fuente: 'excel' });
    if (existe) await data.update('planesRuta', out.id, { estado: 'borrador' });
    await aprender(actor, leido.dias);
    await audit({ actorId: actor.id, action: existe ? 'plan_ruta_reemplazado' : 'plan_ruta_importado', entity: 'plan_ruta', entityId: out.id, after: { representanteId: rep.id, desde, dias: dias.length, zona: out.zona } });
    return { plan: await vista({ ...out, estado: 'borrador' }, desde) };
  }

  async function guardar(actor, input = {}) {
    permitir(esAdmin(actor), 'Solo el administrador crea o cambia el plan de ruta.');
    const rep = await repDe(input.representanteId);
    const mes = String(input.mes ?? '');
    if (!mesOk(mes)) invalido({ mes: 'Elige el mes.' });
    const delMes = validarDias(input.dias, mes);
    const vigente = await versionPara(rep.id, mes);
    // Los días del mes vuelven a la plantilla; las semanas de la plantilla que no salen este mes se conservan.
    const rep2 = new Map((input.dias ?? []).map((d) => [String(d?.fecha ?? ''), d?.repiteDe ?? null]));
    const cambiadas = aPlantilla(delMes.map((d) => ({ ...d, repiteDe: rep2.get(d.fecha) ?? null, dow: diaSemana(d.fecha) })));
    const claves = new Set(cambiadas.map((d) => `${d.semana}|${d.dow}`));
    const semanasMes = new Set(cambiadas.map((d) => d.semana));
    const conservadas = normalizarSemanas(vigente?.dias ?? []).filter((d) => !semanasMes.has(d.semana) && !claves.has(`${d.semana}|${d.dow}`));
    const dias = [...cambiadas, ...conservadas].sort((a, b) => a.semana - b.semana || a.dow - b.dow);
    const ajustes = { ...(vigente?.mes === mes ? vigente.ajustes ?? {} : {}) };
    for (const d of delMes) { if (d.trabajaFeriado) ajustes[d.fecha] = { trabajaFeriado: true }; else delete ajustes[d.fecha]; }
    const zona = normalizeName(input.zona).slice(0, 60) || vigente?.zona || null;
    const { out, previo } = await guardarVersion(actor, rep, mes, { dias, ajustes, zona, horario: validarHorario(input.horario ?? vigente?.horario), fuente: vigente?.fuente ?? 'manual' });
    await aprender(actor, delMes);
    await audit({ actorId: actor.id, action: previo ? 'plan_ruta_guardado' : 'plan_ruta_version', entity: 'plan_ruta', entityId: out.id, before: vigente ? { desde: vigente.mes, total: vigente.costos?.totales?.total ?? null } : null, after: { desde: mes, total: out.costos?.totales?.total ?? null } });
    if (out.estado === 'aprobado') avisar(rep.id, { tipo: 'cronograma', titulo: 'Tu ruta cambió', texto: `Se actualizó tu plan de ruta desde ${mes}.`, enlace: `#miRuta?mes=${mes}` });
    return vista(out, mes);
  }
  const avisar = (id, m) => { if (notificar) Promise.resolve(notificar(id, m)).catch(() => {}); };

  /** Presupuesto de mantenimiento del vehículo (cambio de aceite) desde un mes; se repite cada mes hasta que se cambie. 0 lo quita desde ese mes. */
  async function mantenimiento(actor, representanteId, { mes, monto, nota } = {}) {
    permitir(activo(actor) && ['administrador', 'gerencia'].includes(actor.role), 'Solo la administración o la gerencia asignan el mantenimiento del vehículo.');
    const rep = await repDe(representanteId);
    if (!mesOk(mes)) invalido({ mes: 'Elige el mes.' });
    const n = Number(String(monto ?? '').replace(/[,\s]|RD\$?/gi, ''));
    if (!Number.isFinite(n) || n < 0 || n > 200000) invalido({ monto: 'Escribe un monto entre RD$0 y RD$200,000.' });
    const valor = Math.round(n * 100) / 100;
    const txt = normalizeName(nota).slice(0, 200) || null;
    const [prev] = await data.list('planMantenimiento', { representanteId: rep.id, mes });
    const out = prev ? await data.update('planMantenimiento', prev.id, { monto: valor, nota: txt, asignadoPor: actor.id })
      : await data.insert('planMantenimiento', { representanteId: rep.id, mes, monto: valor, nota: txt, asignadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'plan_mantenimiento', entity: 'plan_mantenimiento', entityId: out.id, before: prev ? { monto: Number(prev.monto), nota: prev.nota ?? null } : null, after: { representanteId: rep.id, mes, monto: valor, nota: txt } });
    return { mes, monto: valor, nota: txt };
  }

  async function aprobar(actor, id) {
    permitir(esAdmin(actor), 'Solo el administrador aprueba el plan de ruta.');
    const p = await data.get('planesRuta', String(id));
    if (!p) throw new HttpError(404, 'El plan no existe.');
    const out = await data.update('planesRuta', p.id, { estado: 'aprobado', aprobadoPor: actor.id, aprobadoAt: now().toISOString() });
    await audit({ actorId: actor.id, action: 'plan_ruta_aprobado', entity: 'plan_ruta', entityId: p.id, after: { desde: p.mes, total: p.costos?.totales?.total ?? null } });
    avisar(p.representanteId, { tipo: 'cronograma', titulo: 'Tu plan de ruta', texto: `Ya está tu plan de ruta desde ${p.mes}: qué provincia y municipio visitas cada día, en la mañana y en la tarde. Se repite cada mes.`, enlace: `#miRuta?mes=${p.mes}` });
    return vista(out, p.mes);
  }

  async function ver(actor, id, mes) {
    const p = await data.get('planesRuta', String(id));
    if (!p) throw new HttpError(404, 'El plan no existe.');
    permitir(ven(actor) || (actor?.id === p.representanteId && p.estado === 'aprobado'));
    return vista(p, mes);
  }
  async function mio(actor, mes) {
    permitir(activo(actor) && actor.role === 'representante', 'Solo para representantes.');
    if (!mesOk(mes)) invalido({ mes: 'Elige el mes.' });
    const p = await versionPara(actor.id, mes, { soloAprobada: true });
    return p ? vista(p, mes) : null;
  }

  /** Lista del mes: todos los representantes con el plan que rige ese mes (o sin plan), para el tablero y el reporte por posición. */
  async function listar(actor, mes) {
    permitir(ven(actor));
    if (!mesOk(mes)) invalido({ mes: 'Elige el mes.' });
    const [reps, planes, zonas, fotos] = await Promise.all([users.listUsers(), data.list('planesRuta'), data.list('zonas'), data.list('fotosPerfil')]);
    const Z = new Map(zonas.map((z) => [z.representanteId, z])); const F = new Map(fotos.map((f) => [f.usuarioId, f.adjunto?.clave ?? null]));
    const out = [];
    for (const u of reps.filter((x) => x.role === 'representante' && x.status === 'activo')) {
      const p = planes.filter((x) => x.representanteId === u.id && x.mes <= mes).sort((a, b) => b.mes.localeCompare(a.mes))[0] ?? null;
      const z = Z.get(u.id);
      const m = p ? await materializar(p, mes) : null;
      const provincias = m ? [...new Set(m.dias.flatMap((d) => [d.am, d.pm]).filter((t) => t?.provincia).map((t) => t.provincia))] : z?.provincias ?? [];
      out.push({ representanteId: u.id, nombre: u.fullName, posicion: u.position ?? null, foto: F.get(u.id) ?? null, zona: p?.zona ?? null, provincias,
        plan: p ? { id: p.id, estado: p.estado, vigenteDesde: p.mes, dias: m.dias.filter((d) => d.seTrabaja !== false).length, feriados: m.dias.filter((d) => d.feriado).length, totales: m.costos.totales, avisos: m.costos.avisos.length } : null });
    }
    return out.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  async function subirFoto(actor, foto, usuarioId = actor.id) {
    permitir(activo(actor) && (usuarioId === actor.id || esAdmin(actor)));
    const adj = await guardarAdjunto(files, { id: usuarioId }, foto, 'foto');
    if (!adj || !/^image\//.test(adj.tipo)) invalido({ foto: 'La foto debe ser JPG, PNG o WEBP.' }, 'La foto debe ser JPG, PNG o WEBP.');
    const previo = (await data.list('fotosPerfil', { usuarioId }))[0];
    const out = previo ? await data.update('fotosPerfil', previo.id, { adjunto: adj }) : await data.insert('fotosPerfil', { usuarioId, adjunto: adj });
    await audit({ actorId: actor.id, action: 'foto_perfil', entity: 'user', entityId: usuarioId, after: { clave: adj.clave } });
    return { foto: out.adjunto.clave };
  }

  /** Foto al registrarse (todavía sin sesión): se guarda a nombre del usuario nuevo. */
  async function fotoRegistro(userId, foto) {
    if (!foto) return null;
    try {
      const adj = await guardarAdjunto(files, { id: userId }, foto, 'foto');
      if (!adj || !/^image\//.test(adj.tipo)) return null;
      await data.insert('fotosPerfil', { usuarioId: userId, adjunto: adj });
      return adj.clave;
    } catch { return null; } // la foto no impide registrarse; la puede subir después en Mi cuenta
  }
  return { mantenimiento, importar, guardar, aprobar, ver, mio, listar, fotoRegistro, feriados: async (actor) => { permitir(activo(actor)); return feriados(); }, guardarFeriados, subirFoto, fotoDe, leerPlanRuta };
}
