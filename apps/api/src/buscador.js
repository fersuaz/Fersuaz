/**
 * Buscador general del panel. Cada rol busca solo en lo que ya puede ver: las fuentes se cargan con las mismas
 * funciones (y permisos) de cada pantalla, nunca leyendo las colecciones directamente. Cada resultado dice a qué
 * pantalla lleva y con qué texto se filtra allí.
 */
import { TIENDA_ACTIVA } from './tienda.js';

export const normalizar = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const GESTION = ['administrador', 'gerencia', 'supervisor'];
const lugar = (x) => [x.municipio, x.provincia].filter(Boolean).join(', ');
const unir = (...xs) => xs.filter(Boolean).join('. ');
const POR_TIPO = 6;
const TOTAL = 40;

/**
 * Qué fuentes busca cada usuario. Cada fuente: tipo (título del grupo), cargar(me) con la función de su pantalla,
 * campos(x) con el texto donde se busca y item(x) con lo que se muestra y a dónde lleva.
 */
function fuentesPara(me, f) {
  const r = me.role; const pos = me.position;
  const G = GESTION.includes(r);
  const out = [];
  const med = (ruta, params = (m) => ({ buscar: m.nombre })) => ({ tipo: 'Medicamentos', cargar: f.medicamentos, filtro: (m) => m.activo !== false,
    campos: (m) => [m.nombre, m.presentacion, m.codigo, m.linea], item: (m) => ({ titulo: m.nombre, detalle: unir(m.presentacion, m.codigo), ruta, params: params(m) }) });
  const farm = (ruta, params) => ({ tipo: 'Farmacias', cargar: f.farmacias,
    campos: (x) => [x.nombre, x.municipio, x.provincia, x.sector], item: (x) => ({ titulo: x.nombre, detalle: lugar(x), ruta, params: params(x) }) });
  const estab = { tipo: 'Establecimientos', cargar: f.establecimientos,
    campos: (x) => [x.nombre, x.municipio, x.provincia, x.sector, x.tipo], item: (x) => ({ titulo: x.nombre, detalle: unir(x.tipo && x.tipo[0].toUpperCase() + x.tipo.slice(1), lugar(x)), ruta: 'establecimientos', params: { buscar: x.nombre } }) };
  const terr = (ruta, params) => ({ tipo: 'Territorios', cargar: async (m) => (await f.territorios(m)).items ?? [],
    campos: (t) => [t.codigo, t.nombre, ...(t.lugares ?? []).flatMap((l) => [l.provincia, ...(l.municipios ?? [])]), ...(t.equipo ?? []).map((e) => e.nombre)],
    item: (t) => ({ titulo: `${t.codigo} ${t.nombre}`, detalle: (t.equipo ?? []).map((e) => e.nombre).join(', ') || 'Sin equipo', ruta, params: params(t) }) });
  if (G) {
    out.push(med('catalogo', (m) => ({ ver: 'medicamentos', buscar: m.nombre })));
    out.push(farm('catalogo', (x) => ({ ver: 'farmacias', buscar: x.nombre })));
    out.push({ tipo: 'Médicos', cargar: f.medicos, campos: (x) => [x.nombre, x.especialidad, x.centro, x.municipio, x.provincia],
      item: (x) => ({ titulo: x.nombre, detalle: unir(x.especialidad, x.centro, lugar(x)), ruta: 'catalogo', params: { ver: 'medicos', buscar: x.nombre } }) });
    out.push(estab);
    out.push({ tipo: 'Representantes', cargar: f.representantes, campos: (x) => [x.fullName, x.position],
      item: (x) => ({ titulo: x.fullName, detalle: x.position ?? 'Representante', ruta: 'representantes', params: { buscar: x.fullName } }) });
    out.push(terr('desTerritorio', (t) => ({ id: t.id })));
    out.push({ tipo: 'Aportes a médicos', cargar: async (m) => (await f.aportes(m)).items ?? [], campos: (x) => [x.medico, x.especialidad, x.tipo],
      item: (x) => ({ titulo: x.medico, detalle: unir(`Aporte ${x.tipo}`, x.estado), ruta: 'aportes', params: { buscar: x.medico } }) });
    out.push({ tipo: 'Reportes de farmacia', cargar: f.reportesFarmacia, campos: (x) => [x.farmacia, x.municipio, x.provincia, x.cargadoPorNombre, x.estado],
      item: (x) => ({ titulo: x.farmacia, detalle: unir(`${x.desde} al ${x.hasta}`, x.estado), ruta: 'reportesFarmacia', params: { buscar: x.farmacia } }) });
    out.push({ tipo: 'Vouchers por revisar', cargar: async (m) => (await f.vouchers(m)).filter((v) => v.estado === 'pendiente'), campos: (x) => [x.referencia, x.farmacia, x.medico, x.dependiente, x.establecimiento],
      item: (x) => ({ titulo: unir(x.farmacia || x.establecimiento, x.referencia && `Ref. ${x.referencia}`), detalle: unir(x.medico, x.dependiente, x.fecha), ruta: 'revisar', params: { buscar: x.referencia || x.farmacia || '' } }) });
    out.push({ tipo: 'Hoteles', cargar: f.hoteles, campos: (x) => [x.nombre, x.municipio, x.provincia],
      item: (x) => ({ titulo: x.nombre, detalle: lugar(x), ruta: 'hoteles', params: { buscar: x.nombre } }) });
    if (TIENDA_ACTIVA) out.push({ tipo: 'Pedidos', cargar: f.pedidos, campos: (x) => [x.numero, x.codigo, x.farmacia, x.cliente, x.estado],
      item: (x) => ({ titulo: unir(x.farmacia || x.cliente, x.numero || x.codigo), detalle: x.estado, ruta: 'pedidos', params: { buscar: x.numero || x.codigo || x.farmacia || '' } }) });
  } else if (r === 'finanzas') {
    out.push({ tipo: 'Reportes de farmacia', cargar: f.reportesFarmacia, campos: (x) => [x.farmacia, x.municipio, x.provincia],
      item: (x) => ({ titulo: x.farmacia, detalle: unir(`${x.desde} al ${x.hasta}`, x.estado), ruta: 'finPagos', params: { buscar: x.farmacia } }) });
    out.push({ tipo: 'Aportes a médicos', cargar: async (m) => (await f.aportes(m)).items ?? [], campos: (x) => [x.medico, x.especialidad],
      item: (x) => ({ titulo: x.medico, detalle: unir(`Aporte ${x.tipo}`, x.estado), ruta: 'finPagos', params: { buscar: x.medico } }) });
  } else if (r === 'representante') {
    out.push(med('invZona'));
    out.push(estab);
    if (pos === 'Vendedor') out.push(farm('catalogo', (x) => ({ ver: 'farmacias', buscar: x.nombre })));
    out.push(terr('misTerritorios', (t) => ({ buscar: t.codigo })));
    // Sus recetas: por médico, lugar o fecha (nunca por datos del paciente).
    out.push({ tipo: 'Mis recetas', cargar: f.recetas, campos: (x) => [x.medico, x.especialidad, x.lugar, x.municipio, x.provincia, x.fecha],
      item: (x) => ({ titulo: x.medico ?? 'Receta', detalle: unir(x.fecha, x.lugar, x.estado), ruta: 'misRecetas', params: { buscar: x.medico ?? '' } }) });
    if (['Vendedor', 'PVC', 'Visitador'].includes(pos)) out.push({ tipo: 'Mis vouchers', cargar: f.vouchers, campos: (x) => [x.referencia, x.farmacia, x.medico, x.establecimiento],
      item: (x) => ({ titulo: unir(x.farmacia || x.establecimiento, x.referencia && `Ref. ${x.referencia}`), detalle: unir(x.fecha, x.estado), ruta: 'misVouchers', params: { buscar: x.referencia || x.farmacia || '' } }) });
  } else if (r === 'dependiente') {
    out.push({ tipo: 'Mis vouchers', cargar: f.vouchers, campos: (x) => [x.referencia, x.farmacia, x.medico, x.establecimiento],
      item: (x) => ({ titulo: unir(x.medico || x.farmacia, x.referencia && `Ref. ${x.referencia}`), detalle: unir(x.fecha, x.estado), ruta: 'misVouchers', params: { buscar: x.referencia || x.medico || x.farmacia || x.establecimiento || '' } }) });
    if (TIENDA_ACTIVA) out.push({ tipo: 'Mis pedidos', cargar: f.pedidos, campos: (x) => [x.numero, x.codigo, x.estado],
      item: (x) => ({ titulo: `Pedido ${x.numero || x.codigo || ''}`.trim(), detalle: x.estado, ruta: 'pedidos', params: { buscar: x.numero || x.codigo || '' } }) });
  }
  // El médico (y cualquier otro rol) busca solo en las pantallas de su menú, que se buscan en el navegador.
  return out;
}

/** Puntaje: el título que empieza con lo buscado va primero; luego, el que lo contiene. */
function puntaje(titulo, q) {
  const t = normalizar(titulo);
  if (t === q || t.startsWith(`${q} `)) return 0;
  if (t.startsWith(q)) return 1;
  if (t.includes(q)) return 2;
  return 3;
}

export function createBuscador(fuentes) {
  /** Busca en todo lo que el usuario puede ver. Devuelve grupos { tipo, items: [{ titulo, detalle, ruta, params }] }. */
  async function buscar(me, texto) {
    const q = normalizar(texto).slice(0, 80);
    if (q.length < 2) return { q, grupos: [] };
    const palabras = q.split(' ');
    const grupos = await Promise.all(fuentesPara(me, fuentes).map(async (s) => {
      let lista;
      try { lista = await s.cargar(me); } catch { return null; } // sin permiso o sin datos: esa fuente no aparece
      const hallados = (Array.isArray(lista) ? lista : []).filter((x) => (s.filtro ? s.filtro(x) : true)).map((x) => {
        const idx = normalizar(s.campos(x).filter(Boolean).join(' '));
        if (!palabras.every((w) => idx.includes(w))) return null;
        const it = s.item(x);
        return { ...it, titulo: String(it.titulo ?? '').slice(0, 140), detalle: it.detalle ? String(it.detalle).slice(0, 200) : '', p: puntaje(it.titulo, q) };
      }).filter(Boolean).sort((a, b) => a.p - b.p || a.titulo.localeCompare(b.titulo, 'es'));
      if (!hallados.length) return null;
      return { tipo: s.tipo, total: hallados.length, items: hallados.slice(0, POR_TIPO).map(({ p, ...x }) => x) };
    }));
    let resto = TOTAL;
    const out = grupos.filter(Boolean).map((g) => { const items = g.items.slice(0, Math.max(0, resto)); resto -= items.length; return { ...g, items }; }).filter((g) => g.items.length);
    return { q, grupos: out };
  }
  return { buscar };
}
