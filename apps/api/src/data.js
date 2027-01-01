import { randomUUID } from 'node:crypto';

/**
 * Colecciones del módulo comercial (dependientes y promotoras).
 * Cada una tiene tabla propia en PostgreSQL (migración 002). `json` = columnas JSONB.
 */
export const COLECCIONES = {
  medicamentos: { tabla: 'medicamentos', campos: ['codigo', 'nombre', 'linea', 'presentacion', 'precio', 'activo', 'descripcion', 'ficha', 'imagenes', 'publicado', 'unidadesPorCaja', 'margenFarmacia', 'formaDefecto'], json: ['ficha', 'imagenes'] },
  pedidos: { tabla: 'pedidos', campos: ['numero', 'farmaciaId', 'creadoPor', 'items', 'total', 'unidades', 'pago', 'comprobante', 'nota', 'estado', 'historial', 'vendedorId', 'provincia', 'municipio'], json: ['items', 'comprobante', 'historial'] },
  farmacias: { tabla: 'farmacias', campos: ['nombre', 'provincia', 'municipio', 'sector', 'direccion', 'telefono', 'lat', 'lng', 'placeId', 'fuente', 'estado', 'creadoPor', 'fotos'], json: ['fotos'] },
  medicos: { tabla: 'medicos', campos: ['nombre', 'tratamiento', 'fusionadoCon', 'especialidad', 'centro', 'provincia', 'municipio', 'estado', 'creadoPor', 'telefono', 'direccion', 'redes', 'establecimientoId', 'lat', 'lng', 'placeId', 'fuente', 'usuarioId', 'lugares', 'aporteSolicitado', 'aporteConfirmado', 'aporteCambioTipo', 'aporteCambioMotivo', 'aporteCambioAt', 'noEsMismo', 'porAsignarQuitado', 'matricula'], json: ['redes', 'lugares', 'noEsMismo', 'porAsignarQuitado'] },
  vouchers: { tabla: 'vouchers', campos: ['dependienteId', 'farmacia', 'referencia', 'fecha', 'periodo', 'items', 'total', 'estado', 'decididoPor', 'motivo', 'registradoPor', 'foto', 'fotoHuella', 'fotoDhash', 'medicoId', 'medico', 'corregible', 'nota', 'decididoAt', 'correcciones', 'establecimientoId', 'fechaLeida', 'fechaLeidaNota'], json: ['items', 'foto'] },
  cierres: { tabla: 'cierres_comision', campos: ['dependienteId', 'periodo', 'desde', 'hasta', 'ventas', 'porcentaje', 'comision', 'voucherIds', 'cerradoPor', 'pagadoAt', 'pagadoPor', 'pagoReferencia', 'pagoDestinatario', 'pagoCuenta'], json: ['voucherIds', 'pagoCuenta'] },
  operativos: { tabla: 'operativos', campos: ['promotoraId', 'fecha', 'provincia', 'municipio', 'centro'], json: [] },
  recetas: { tabla: 'recetas', campos: ['promotoraId', 'operativoId', 'medicoId', 'fecha', 'provincia', 'municipio', 'items', 'adjunto', 'pacienteId', 'fotoHuella', 'fotoDhash', 'cargadoPor', 'establecimientoId', 'estado', 'motivo', 'nota', 'decididoPor', 'decididoAt', 'corregible'], json: ['items', 'adjunto'] },
  pacientes: { tabla: 'pacientes', campos: ['telefono', 'nombre', 'creadoPor'], json: [] },
  inventario: { tabla: 'inventario', campos: ['farmaciaId', 'medicamentoId', 'unidades', 'fechaCorte', 'registradoPor', 'fuente', 'loteVenta', 'colocado', 'vendido', 'sinVoucher'], json: [] },
  planDias: { tabla: 'plan_dias_representante', campos: ['representanteId', 'diasDentro', 'diasFuera', 'fuente', 'actualizadoPor'], json: [] },
  ventasFarmacia: { tabla: 'ventas_farmacia', campos: ['farmaciaId', 'medicamentoId', 'unidades', 'precioUnitario', 'monto', 'fecha', 'factura', 'provincia', 'municipio', 'lote', 'fuente', 'archivo', 'cargadoPor'], json: [] },
  codigosCorreo: { tabla: 'codigos_correo', campos: ['userId', 'correo', 'hash', 'expira', 'intentos', 'usadoEn', 'proposito'], json: [] },
  llavesAcceso: { tabla: 'llaves_acceso', campos: ['userId', 'credencial', 'clavePublica', 'alg', 'contador', 'nombre', 'transportes', 'ultimoUso'], json: ['clavePublica', 'transportes'] },
  desafiosAcceso: { tabla: 'desafios_acceso', campos: ['hash', 'tipo', 'userId', 'expira', 'usadoEn'], json: [] },
  codigosRegistro: { tabla: 'codigos_registro', campos: ['correo', 'hash', 'expira', 'intentos', 'usadoEn', 'verificadoEn', 'cuentaId', 'via'], json: [] },
  correosSeguros: { tabla: 'correos_seguros', campos: ['userId', 'frase'], json: [] },
  invitaciones: { tabla: 'invitaciones', campos: ['email', 'nombre', 'telefono', 'rol', 'hash', 'expira', 'estado', 'creadoPor', 'usuarioId', 'enviadoEn'], json: [] },
  configuracion: { tabla: 'configuracion', campos: ['clave', 'valor', 'actualizadoPor'], json: ['valor'] },
  saludEventos: { tabla: 'salud_eventos', campos: ['dia', 'tipo', 'metodo', 'ruta', 'estado', 'ms', 'instancia', 'detalle'], json: [] },
  perfiles: { tabla: 'perfiles_viatico', campos: ['representanteId', 'residencia', 'vehiculo', 'tarifaAlimentacion', 'reembolsoPorKm', 'topeCombustible', 'publico', 'comidaDesglose', 'actualizadoPor'], json: ['residencia', 'vehiculo', 'publico', 'comidaDesglose'] },
  precios: { tabla: 'precios_combustible', campos: ['combustible', 'precioGalon', 'vigenteDesde', 'fuente', 'enlace', 'registradoPor'], json: [] },
  jornadas: { tabla: 'jornadas', campos: ['representanteId', 'cronogramaId', 'fecha', 'paradas', 'kmEstimados', 'kmFuente', 'kmReales', 'conAlimentacion', 'hospedaje', 'peajes', 'estacionamiento', 'otros', 'estado'], json: ['paradas', 'hospedaje'] },
  establecimientos: { tabla: 'establecimientos', campos: ['tipo', 'nombre', 'provincia', 'municipio', 'sector', 'direccion', 'telefono', 'lat', 'lng', 'placeId', 'fuente', 'estado', 'creadoPor', 'descarteMotivo', 'descartadoPor', 'fotos'], json: ['fotos'] },
  zonas: { tabla: 'zonas_representante', campos: ['representanteId', 'provincias', 'municipios', 'excluidos', 'cartera', 'actualizadoPor'], json: ['provincias', 'municipios', 'excluidos', 'cartera'] },
  vehiculosAgregados: { tabla: 'vehiculos_agregados', campos: ['anio', 'marca', 'modelo', 'version', 'kmPorGalon', 'combustible', 'creadoPor'], json: [] },
  cuentasBanco: { tabla: 'cuentas_banco', campos: ['usuarioId', 'medicoId', 'farmaciaId', 'banco', 'tipo', 'numero', 'titular', 'correo', 'identificacion', 'actualizadoPor'], json: [] },
  hoteles: { tabla: 'hoteles', campos: ['nombre', 'provincia', 'municipio', 'direccion', 'telefono', 'lat', 'lng', 'placeId', 'calificacion', 'fuente', 'precioNoche', 'requisitos', 'notas', 'verificadoPor', 'verificadoEn', 'estado', 'creadoPor', 'desayunoIncluido', 'valorDesayuno', 'comprobanteFiscal', 'precioIncluyeItbis', 'fotos'], json: ['requisitos', 'fotos'] },
  preregistros: { tabla: 'preregistros', campos: ['email', 'nombre', 'telefono', 'posicion', 'provincias', 'estado', 'usuarioId', 'creadoPor'], json: ['provincias'] },
  preciosMedicamento: { tabla: 'precios_medicamento', campos: ['medicamentoId', 'precio', 'vigenteDesde', 'fuente', 'registradoPor'], json: [] },
  nochesFuera: { tabla: 'noches_fuera', campos: ['representanteId', 'fecha', 'provincia', 'municipio', 'hotelId', 'nota', 'creadoPor'], json: [] },
  calendario: { tabla: 'calendario_eventos', campos: ['codigo', 'titulo', 'categoria', 'fechaOriginal', 'fecha', 'fechaEfectiva', 'fechaFinal', 'recurrencia', 'descripcion', 'contenido', 'puntos', 'total', 'campana', 'area', 'producto', 'familia', 'feriado', 'interno', 'estado', 'responsableId', 'plazo', 'publicacion', 'fuente', 'verificacion', 'verificado', 'aprobadoMedicoPor', 'historia', 'alertas', 'comentarios', 'historial'], json: ['contenido', 'puntos', 'alertas', 'comentarios', 'historial'] },
  bandeja: { tabla: 'bandeja_recetas', campos: ['usuarioId', 'adjunto', 'huella', 'origen', 'remitente', 'mensajeId', 'estado', 'recetaId', 'motivo'], json: ['adjunto'] },
  closeupReportes: { tabla: 'closeup_reportes', campos: ['medicoId', 'mes', 'items', 'nota', 'cargadoPor', 'enviadoAt', 'enviadoPor', 'envios'], json: ['items'] },
  closeupCargas: { tabla: 'closeup_cargas', campos: ['mes', 'geografia', 'periodo', 'archivo', 'estado', 'resumen', 'cargadoPor', 'aplicadaPor', 'aplicadaAt'], json: ['resumen'] },
  closeupDatos: { tabla: 'closeup_datos', campos: ['cargaId', 'datos'], json: ['datos'] },
  closeupMercados: { tabla: 'closeup_mercados', campos: ['mercado', 'medicamentoId', 'aplica'], json: [] },
  aporteConfigs: { tabla: 'aporte_configs', campos: ['tipo', 'version', 'config', 'nota', 'creadoPor'], json: ['config'] },
  aporteParticipaciones: { tabla: 'aporte_participaciones', campos: ['medicoId', 'tipo', 'fechaAceptacion', 'fechaInicio', 'fechaActivacion', 'montoMensual', 'metaMeses', 'medicamentos', 'estadoManual', 'motivo', 'creadoPor', 'actualizadoPor', 'corteMes', 'corteMotivo', 'cortePor', 'corteAt', 'diaPago', 'acuerdosCiclo'], json: ['medicamentos', 'acuerdosCiclo'] },
  aportePeriodos: { tabla: 'aporte_periodos', campos: ['participacionId', 'tipo', 'mes', 'configId', 'entrada', 'resultado', 'generado', 'pagable', 'diferido', 'logrado', 'ciclo', 'fuente', 'cerradoPor'], json: ['entrada', 'resultado'] },
  cumpleObsequios: { tabla: 'cumple_obsequios', campos: ['usuarioId', 'anio', 'estado', 'nota', 'registradoPor'], json: [] },
  reportesArticulos: { tabla: 'reportes_articulos', campos: ['periodo', 'version', 'estado', 'archivoNombre', 'archivoTipo', 'archivoClave', 'archivoHash', 'archivoTam', 'resumen', 'cargadoPor', 'publicadoPor', 'publicadoAt', 'descartadoPor'], json: ['resumen'] },
  reportesArticulosLineas: { tabla: 'reportes_articulos_lineas', campos: ['reporteId', 'articulo', 'pueblo', 'unidades'], json: [] },
  pueblosTerritorio: { tabla: 'pueblos_territorio', campos: ['puebloNorm', 'pueblo', 'territorioId', 'provincia', 'municipio', 'asignadoPor'], json: [] },
  articulosMedicamento: { tabla: 'articulos_medicamento', campos: ['articuloNorm', 'articulo', 'medicamentoId', 'asignadoPor'], json: [] },
  cronogramasTrabajo: { tabla: 'cronogramas_trabajo', campos: ['titulo', 'tipo', 'fecha', 'mes', 'horaInicio', 'actividades', 'visible', 'flyer', 'pdf', 'destinatarios', 'correosExtra', 'envios', 'estado', 'creadoPor', 'actualizadoPor', 'lugar', 'categoria', 'lecturas', 'personas'], json: ['actividades', 'flyer', 'pdf', 'destinatarios', 'correosExtra', 'envios', 'lecturas', 'personas'] },
  metasRepresentante: { tabla: 'metas_representante', campos: ['representanteId', 'medicosAporte', 'paqueteSalarial', 'etapa', 'actualizadoPor'], json: [] },
  planMantenimiento: { tabla: 'plan_mantenimiento', campos: ['representanteId', 'mes', 'monto', 'nota', 'asignadoPor'], json: [] },
  planesRuta: { tabla: 'planes_ruta', campos: ['representanteId', 'mes', 'zona', 'horario', 'dias', 'costos', 'ajustes', 'estado', 'fuente', 'creadoPor', 'aprobadoPor', 'aprobadoAt'], json: ['horario', 'dias', 'costos', 'ajustes'] },
  fotosPerfil: { tabla: 'fotos_perfil', campos: ['usuarioId', 'adjunto'], json: ['adjunto'] },
  soporteTickets: { tabla: 'soporte_tickets', campos: ['numero', 'usuarioId', 'nombre', 'rol', 'posicion', 'categoria', 'asunto', 'estado', 'mensajes', 'ultimoMensajeAt', 'ultimoDeGestion', 'atendidoPor', 'resueltoAt'], json: ['mensajes'] },
  reportesFarmacia: { tabla: 'reportes_farmacia', campos: ['farmaciaId', 'cargadoPor', 'desde', 'hasta', 'paginas', 'montoDeclarado', 'montoAprobado', 'nota', 'estado', 'motivo', 'decididoPor', 'decididoAt', 'pagadoAt', 'pagadoPor', 'pagoReferencia', 'pagoCuenta', 'items', 'itemsTotal', 'itemsPor', 'comisionPct', 'montoComision', 'montoPagado'], json: ['paginas', 'pagoCuenta', 'items'] },
  aportePagos: { tabla: 'aporte_pagos', campos: ['participacionId', 'tipo', 'clave', 'meses', 'monto', 'isr', 'neto', 'detalle', 'pagadoPor', 'referencia'], json: ['meses', 'detalle'] },
  cronogramas: { tabla: 'cronogramas', campos: ['representanteId', 'fecha', 'lugares', 'nota', 'estado', 'motivo', 'creadoPor', 'kmEstimado', 'minutosEstimados', 'kmOrigen', 'duermeFuera', 'hotelId'], json: ['lugares'] },
  territorios: { tabla: 'territorios', campos: ['codigo', 'nombre', 'lugares', 'nota', 'estado', 'creadoPor'], json: ['lugares'] },
  territorioEquipo: { tabla: 'territorio_equipo', campos: ['territorioId', 'representanteId', 'activo', 'desde', 'hasta', 'motivo', 'agregadoPor', 'quitadoPor'], json: [] },
  reportesVentas: { tabla: 'reportes_ventas', campos: ['periodo', 'version', 'estado', 'archivoNombre', 'archivoTipo', 'archivoClave', 'archivoHash', 'archivoTam', 'resumen', 'cargadoPor', 'publicadoPor', 'publicadoAt', 'descartadoPor'], json: ['resumen'] },
  reportesVentasLineas: { tabla: 'reportes_ventas_lineas', campos: ['reporteId', 'territorioId', 'codigo', 'nombreArchivo', 'ventaBruta', 'generico', 'populares', 'suministro', 'notaCredito', 'netaEtica', 'netaVendedor', 'objetivoArchivo', 'calificacionArchivo'], json: [] },
  metasGenerales: { tabla: 'metas_generales', campos: ['periodo', 'meta', 'motivo', 'actualizadoPor'], json: [] },
  metasTerritorio: { tabla: 'metas_territorio', campos: ['periodo', 'territorioId', 'metaBase', 'reajuste', 'motivo', 'actualizadoPor'], json: [] },
  bannerVentas: { tabla: 'banner_ventas', campos: ['periodo', 'fechaCorte', 'reporteId', 'reporteVersion', 'ventasReporte', 'pendientes', 'meta', 'titulo', 'pie', 'imagen', 'envios', 'creadoPor'], json: ['imagen', 'envios'] },
  vacaciones: { tabla: 'vacaciones', campos: ['usuarioId', 'desde', 'hasta', 'nota', 'estado', 'terminadaAt', 'terminadaPor', 'motivoFin', 'recetasPermitidas', 'permitidasPor', 'creadoPor'], json: [] },
  campanas: { tabla: 'campanas', campos: ['titulo', 'mensaje', 'enlace', 'tipo', 'grupos', 'banner', 'mostrarBanner', 'bannerHasta', 'revisionMedica', 'estado', 'destinatarios', 'total', 'enviadaAt', 'enviadaPor', 'creadoPor', 'actualizadoPor', 'lecturas'], json: ['grupos', 'banner', 'revisionMedica', 'destinatarios', 'lecturas'] },
  notificaciones: { tabla: 'notificaciones', campos: ['usuarioId', 'tipo', 'titulo', 'texto', 'enlace', 'leida', 'correo'], json: [] },
  presupuestos: { tabla: 'presupuestos_viatico', campos: ['representanteId', 'mes', 'detalle', 'supuestos', 'total', 'estado', 'montoAprobado', 'aprobadoPor', 'motivo', 'desembolsos', 'gastos', 'liquidacion', 'ajustes', 'origen'], json: ['detalle', 'supuestos', 'desembolsos', 'gastos', 'liquidacion', 'ajustes'] },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SNAKE = new Map(); // se calcula una vez por nombre de campo (antes, por cada campo de cada fila)
const snake = (s) => { let v = SNAKE.get(s); if (v === undefined) { v = s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()); SNAKE.set(s, v); } return v; };

function check(col) {
  const c = COLECCIONES[col];
  if (!c) throw new Error(`Colección desconocida: ${col}`);
  return c;
}

/** Implementación en memoria (pruebas y desarrollo). */
/** Filtro por rango en list(): { campo: { desde: 'AAAA-MM-DD', hasta: 'AAAA-MM-DD' } } (cualquiera de los dos es opcional). */
const esRango = (v) => v != null && typeof v === 'object' && !Array.isArray(v) && ('desde' in v || 'hasta' in v);
const enRango = (x, { desde, hasta }) => { if (x == null || x === '') return false; const t = String(x).slice(0, 10); return (desde == null || t >= desde) && (hasta == null || t <= hasta); };
/** Rango de fechas de un mes AAAA-MM (último día real, válido para columnas date). */
export function rangoMes(mes) {
  const [y, m] = String(mes).split('-').map(Number);
  if (!y || !m) return null;
  return { desde: `${mes}-01`, hasta: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
/** { fecha: rango del mes } para list(); {} si el mes no es válido (entonces no filtra). */
export const fechaDelMes = (mes) => { const r = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes)) ? rangoMes(mes) : null; return r ? { fecha: r } : {}; };
/** Rango de varios meses: del primer día de `desde` al último de `hasta`. */
export const rangoMeses = (desde, hasta) => ({ desde: rangoMes(desde).desde, hasta: rangoMes(hasta).hasta });

export class MemoryData {
  /** Sube con cada escritura: sirve para saber si un reporte guardado en memoria sigue al día. */
  version = 0;
  constructor() { this.db = Object.fromEntries(Object.keys(COLECCIONES).map((k) => [k, new Map()])); }
  async insert(col, obj) { this.version++;
    check(col);
    const row = { id: randomUUID(), createdAt: new Date().toISOString(), ...structuredClone(obj) };
    this.db[col].set(row.id, row);
    return structuredClone(row);
  }
  async get(col, id) { check(col); const r = this.db[col].get(id); return r ? structuredClone(r) : null; }
  async update(col, id, patch) { this.version++;
    check(col);
    const cur = this.db[col].get(id); if (!cur) return null;
    const row = { ...cur, ...structuredClone(patch), updatedAt: new Date().toISOString() };
    this.db[col].set(id, row);
    return structuredClone(row);
  }
  async remove(col, id) { this.version++; check(col); return this.db[col].delete(id); }
  /** Tamaño de la base en bytes: en memoria no aplica. */
  async tamanoBase() { return null; }
  async list(col, where = {}) {
    check(col);
    return [...this.db[col].values()]
      .filter((r) => Object.entries(where).every(([k, v]) => (esRango(v) ? enRango(r[k], v) : r[k] === v)))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map((r) => structuredClone(r));
  }
}

/** Implementación PostgreSQL. Solo columnas de la lista blanca; consultas parametrizadas. */
export class PgData {
  /** Sube con cada escritura: sirve para saber si un reporte guardado en memoria sigue al día. */
  version = 0;
  constructor(pool) { this.pool = pool; }
  /** Tamaño de la base en bytes (para el aviso de salud). */
  async tamanoBase() { const { rows } = await this.pool.query('SELECT pg_database_size(current_database())::bigint AS b'); return Number(rows[0]?.b ?? 0); }
  #row(col, r) {
    if (!r) return null;
    const c = check(col);
    const out = { id: r.id, createdAt: r.created_at, updatedAt: r.updated_at ?? undefined };
    for (const f of c.campos) {
      let v = r[snake(f)];
      if (v instanceof Date) v = v.toISOString().slice(0, 10);
      if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) && ['itemsTotal', 'meta', 'metaBase', 'reajuste', 'ventaBruta', 'generico', 'populares', 'suministro', 'notaCredito', 'netaEtica', 'netaVendedor', 'objetivoArchivo', 'total', 'margenFarmacia', 'ventas', 'porcentaje', 'comision', 'precioGalon', 'kmEstimados', 'kmReales', 'peajes', 'estacionamiento', 'otros', 'tarifaAlimentacion', 'reembolsoPorKm', 'montoAprobado', 'montoDeclarado', 'precio', 'lat', 'lng', 'precioNoche', 'calificacion', 'topeCombustible', 'kmPorGalon', 'kmEstimado', 'precioUnitario', 'monto', 'valorDesayuno', 'generado', 'pagable', 'diferido', 'isr', 'neto', 'montoMensual', 'ventasReporte', 'pendientes'].includes(f)) v = Number(v);
      out[f] = v;
    }
    return out;
  }
  async insert(col, obj) { this.version++;
    const c = check(col);
    const keys = c.campos.filter((f) => obj[f] !== undefined);
    const vals = keys.map((f) => ((c.json ?? []).includes(f) ? JSON.stringify(obj[f]) : obj[f]));
    const sql = `INSERT INTO ${c.tabla} (${keys.map(snake).join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`;
    const { rows } = await this.pool.query(sql, vals);
    return this.#row(col, rows[0]);
  }
  async get(col, id) {
    const c = check(col);
    if (!UUID.test(String(id))) return null;
    const { rows } = await this.pool.query(`SELECT * FROM ${c.tabla} WHERE id = $1`, [id]);
    return this.#row(col, rows[0]);
  }
  async update(col, id, patch) { this.version++;
    const c = check(col);
    if (!UUID.test(String(id))) return null;
    const keys = c.campos.filter((f) => patch[f] !== undefined);
    if (!keys.length) return this.get(col, id);
    const vals = keys.map((f) => ((c.json ?? []).includes(f) ? JSON.stringify(patch[f]) : patch[f]));
    const sql = `UPDATE ${c.tabla} SET ${keys.map((f, i) => `${snake(f)} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`;
    const { rows } = await this.pool.query(sql, [id, ...vals]);
    return this.#row(col, rows[0]);
  }
  async remove(col, id) { this.version++;
    const c = check(col);
    if (!UUID.test(String(id))) return false;
    const { rowCount } = await this.pool.query(`DELETE FROM ${c.tabla} WHERE id = $1`, [id]);
    return rowCount > 0;
  }
  // Catálogos que se leen completos en muchas pantallas. Se guardan en memoria y, antes de usarlos, se pregunta a la
  // base de datos si cambiaron (cantidad, último creado y último cambiado): una consulta de 1 ms en vez de leer miles de
  // filas. Funciona igual con varios servidores, porque la huella sale de la base de datos y no de este servidor.
  static CATALOGOS = new Set(['farmacias', 'establecimientos', 'medicos', 'medicamentos', 'zonas', 'hoteles']);
  #catalogo = new Map();
  async #huella(tabla) {
    const { rows } = await this.pool.query(`SELECT count(*)::int AS n, max(created_at) AS c, max(updated_at) AS u FROM ${tabla}`);
    const r = rows[0]; return `${r.n}|${r.c?.toISOString?.() ?? ''}|${r.u?.toISOString?.() ?? ''}`;
  }
  async list(col, where = {}) {
    const c = check(col);
    const keys = Object.keys(where).filter((k) => c.campos.includes(k));
    if (!keys.length && PgData.CATALOGOS.has(col)) {
      const h = await this.#huella(c.tabla); const x = this.#catalogo.get(col);
      if (x && x.huella === h) return structuredClone(x.filas);
      const { rows } = await this.pool.query(`SELECT * FROM ${c.tabla} ORDER BY created_at`);
      const filas = rows.map((r) => this.#row(col, r));
      this.#catalogo.set(col, { huella: h, filas });
      return structuredClone(filas);
    }
    // Igualdad (valor simple) o rango ({ desde, hasta }, ambos incluidos): el filtro lo hace la base de datos.
    const conds = []; const vals = [];
    for (const k of keys) {
      const v = where[k];
      if (esRango(v)) {
        if (v.desde != null) { vals.push(v.desde); conds.push(`${snake(k)} >= $${vals.length}`); }
        if (v.hasta != null) { vals.push(v.hasta); conds.push(`${snake(k)} <= $${vals.length}`); }
      } else { vals.push(v); conds.push(`${snake(k)} = $${vals.length}`); }
    }
    const { rows } = await this.pool.query(`SELECT * FROM ${c.tabla} ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''} ORDER BY created_at`, vals);
    return rows.map((r) => this.#row(col, r));
  }
}
