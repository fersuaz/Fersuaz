import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { gzip } from 'node:zlib';
import { SinRevisionDominio, crearRevisorDominios, revisarCorreo } from './correo-dominio.js';
import { pathToFileURL } from 'node:url';
import { MemoryStore, PostgresStore } from './store.js';
import { MemoryData, PgData } from './data.js';
import { MemoryFiles, crearArchivos } from './files.js';
import { createAuthService, AuthError } from './auth.js';
import { createComercial } from './comercial.js';
import { createViaticos, COMBUSTIBLE_LABEL } from './viaticos.js';
import { SinMapas, crearMapas } from './mapas.js';
import { createTerritorio, provinciaOficial, municipioOficial } from './territorio.js';
import { normalizeName, normalizePhone, leerCoordenadas, tratamientoPorSexo } from './validation.js';
import { coordsDeEnlace, abrirEnlace, esHostGoogle } from './enlace-mapa.js';
import { createNotificaciones } from './notificaciones.js';
import { createMarketing } from './marketing.js';
import { SinCorreo, crearCorreo, bienvenida, plantilla, explicarSes } from './correo.js';
import { conMarca, errorFrase } from './correo-marco.js';
import { createInvitaciones } from './invitaciones.js';
import { canApprove } from './roles.js';
import { actualizarDesdeMicm } from './combustible-micm.js';
import { SinLugares, crearLugares } from './lugares.js';
import { createBarrido } from './barrido-google.js';
import { createHoteles, REQUISITOS } from './hoteles.js';
import { createFotosLugares } from './fotos-lugares.js';
import { createInicio } from './inicio.js';
import { createVehiculos, createVehiculosAgregados } from './vehiculos.js';
import { createVentas } from './ventas.js';
import { hoyRD } from './periodos.js';
import { createInventarioZona } from './inventario-zona.js';
import { createDesempenoTerritorios } from './desempeno-territorios.js';
import { createDesempenoReportes, nombrePeriodo } from './desempeno-reportes.js';
import { createDesempenoResultados } from './desempeno-resultados.js';
import { createMetasEtapas } from './metas-etapas.js';
import { createCronogramasTrabajo } from './cronogramas-trabajo.js';
import { createDesempenoArticulos } from './desempeno-articulos.js';
import { createLectorIA } from './lector-ia.js';
import { createAltaRepresentantes } from './representantes.js';
import { createBanco, BANCOS, TIPOS_CUENTA, BANCOS_MEDICO } from './banco.js';
import { createTienda } from './tienda.js';
import { createMedicos, pareceMedico, POR_CONFIRMAR } from './medicos.js';
import { createTour } from './tour.js';
import { createVacaciones } from './vacaciones.js';
import { createBannerVentas } from './banner-ventas.js';
import { createMedicosDup } from './medicos-dup.js';
import { createReportesFarmacia } from './reportes-farmacia.js';
import { createFinanzas } from './finanzas.js';
import { createPlanRuta } from './plan-ruta.js';
import { createMetas } from './metas.js';
import { createMovimiento } from './movimiento.js';
import { createProyeccion } from './proyeccion.js';
import { crearMemoria } from './memoria.js';
import { crearLider } from './lider.js';
import { createKpis } from './kpis.js';
import { createAportes } from './aportes.js';
import { createSugerencias } from './sugerencias.js';
import { signSession, verifySession } from './security.js';
import { POSITIONS, ROLE_LABELS, SELF_REGISTERABLE } from './roles.js';
import { createBuscador } from './buscador.js';
import { createAcceso } from './acceso.js';
import { createSoporte } from './soporte.js';
import { calendarioRecetas } from './recetas-calendario.js';
import { createCentroMedicos } from './centro-medicos.js';
import { createRecordatorios, tratamientoDe } from './recordatorios.js';
import { createCumpleanos, validarFechaNacimiento } from './cumpleanos.js';
import { createVerificacionCorreo } from './verificacion-correo.js';
import { createSalud, detalleError } from './salud.js';
import { createReporteLote } from './reporte-lote.js';
import { createDosFactores } from './dos-factores.js';
import { createLlaves, rpDe } from './llaves.js';
import { createCuentasPrueba } from './cuentas-prueba.js';
import { createBandeja } from './bandeja.js';
import { createMiProgreso, aporteSinMontos } from './mi-progreso.js';
import { createCloseUp } from './closeup.js';
import { createCloseUpCarga } from './closeup-carga.js';
import { createCloseUpVistas } from './closeup-vistas.js';
import { createCloseUpAuto } from './closeup-auto.js';
import { createBancoImportar } from './banco-importar.js';
import { createCalendario } from './calendario.js';
import { errorCorreo, sugerirCorreo } from './correo-forma.js';

const MAX_BODY = 32 * 1024;
const MAX_BODY_ADJUNTO = 8 * 1024 * 1024; // receta con foto de hasta 5 MB en base64

async function readRaw(req, limit = MAX_BODY) {
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new AuthError(413, 'La solicitud es demasiado grande.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit = MAX_BODY) {
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new AuthError(413, 'La solicitud es demasiado grande.');
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString() || '{}'); }
  catch { throw new AuthError(400, 'El cuerpo no es JSON válido.'); }
}

const publico = ({ passwordHash, ...u }) => u;

export function createApp({ store, data = new MemoryData(), files = new MemoryFiles(), mapas = new SinMapas(), lugares = new SinLugares(), correo = new SinCorreo(), sitio = 'https://fersuaz.net', micmFetch = fetch, vehiculosFetch = fetch, enlaceFetch = fetch, barridoPausa, sessionSecret, allowedOrigins = [], now, lectorIA = null, lectorFecha = null, lectorReceta = null, webauthnRpId = process.env.WEBAUTHN_RP_ID || null, dominios = new SinRevisionDominio(), whatsappEnv = process.env, whatsappFetch = fetch }) {
  // Todos los correos con la marca de FERSUAZ (27/12/2026): frase de Correos seguros de quien recibe y redes sociales.
  correo = conMarca(correo, {
    sitio,
    frasePara: async (email) => { const u = email ? await store.findUserByEmail(email) : null; if (!u) return undefined; const [f] = await data.list('correosSeguros', { userId: u.id }); return f?.frase ?? null; },
    redes: () => mkt.redes(),
  });
  const n = createNotificaciones({ data, users: store, correo, sitio });
  const avisar = (fn) => fn().catch((e) => console.error('Notificación:', e.message));
  const t = createTerritorio({ data, users: store, audit: (e) => store.addAudit(e), now });
  const farmaciaActiva = async (id) => { const f = await data.get('farmacias', id); return f && !['inactiva', 'inactivo'].includes(f.estado) ? f : null; };
  /** Farmacia escrita por una dependiente que no la encontró: se crea pendiente de validar (o se reutiliza si ya existe). */
  const farmaciaNueva = async ({ nombre, provincia, municipio }) => {
    const n = normalizeName(nombre); const p = provinciaOficial(provincia); const m = p ? municipioOficial(p, municipio) : null;
    const errores = {};
    if (n.length < 2) errores.pharmacy = 'Escribe el nombre de la farmacia donde trabajas.';
    if (!p) errores.province = 'Elige la provincia de tu farmacia.';
    else if (!m) errores.municipio = 'Elige el municipio de tu farmacia.';
    if (Object.keys(errores).length) return { errores };
    const sin = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const ya = (await data.list('farmacias', { municipio: m })).find((f) => sin(f.nombre) === sin(n) && f.estado !== 'inactiva');
    if (ya) return { farmacia: ya };
    const f = await data.insert('farmacias', { nombre: n, provincia: p, municipio: m, fuente: 'manual', estado: 'pendiente' });
    await store.addAudit({ action: 'farmacia_creada', entity: 'farmacia', entityId: f.id, after: { nombre: n, municipio: m, fuente: 'registro_dependiente' } });
    return { farmacia: f };
  };
  // El servicio de médicos se crea más abajo; el registro lo usa al llamar (después de crearse).
  const auth = createAuthService(store, { preregistro: { buscar: t.buscarPreregistro, confirmar: t.confirmarPreregistro }, farmaciaPara: farmaciaActiva, farmaciaNueva,
    revisarCorreo: (email, input) => revisarCorreo(email, dominios, { confirmado: input?.correoConfirmado === true }),
    pruebaCorreo: { revisar: (email, input) => verifCorreo.registroPrueba(email, { sinCodigo: input?.sinCodigo === true }), usada: (p, id) => verifCorreo.registroUsado(p, id) },
    registroMedico: { validar: (i) => medicos.validarRegistro(i), crear: (u, d) => medicos.crearDesdeRegistro(u, d), alDecidir: (u, ok, c) => medicos.alDecidirCuenta(u, ok, c) } });
  const c = createComercial({ data, users: store, files, audit: (e) => store.addAudit(e), now, lectorFecha, lectorReceta });
  const bandeja = createBandeja({ data, store, files, comercial: c.promotoras, audit: (e) => store.addAudit(e), hoy: () => hoyRD(now ? now() : new Date()), env: whatsappEnv, fetchWA: whatsappFetch });
  const hoteles = createHoteles({ data, audit: (e) => store.addAudit(e), now: now ?? (() => new Date()) });
  const fotosL = createFotosLugares({ data, lugares, audit: (e) => store.addAudit(e), now: now ?? (() => new Date()) });
  const v = createViaticos({ data, users: store, files, mapas, hoteles, notificar: n.notificar, notificarRoles: n.notificarRoles, audit: (e) => store.addAudit(e), now });

  const GESTION_LUGARES = ['administrador', 'gerencia', 'supervisor'];
  const sinAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  /** Provincia y municipio oficiales del lugar según Google, si se pueden reconocer. */
  function zonaGoogle(r) {
    const limpio = (x) => String(x ?? '').replace(/^(Provincia|Municipio)( de)?\s+/i, '').replace(/\s+Province$/i, '').trim();
    const prov = r?.zona?.provincia ? provinciaOficial(limpio(r.zona.provincia)) : null;
    if (!prov || !r.zona.municipio) return null;
    let mun = municipioOficial(prov, limpio(r.zona.municipio));
    if (!mun) { // "Sabaneta" → "San Ignacio de Sabaneta": si un solo municipio oficial contiene el nombre
      const k = sinAcento(limpio(r.zona.municipio)); const xs = t.division().municipios[prov].filter((m) => sinAcento(m).includes(k));
      if (k.length >= 4 && xs.length === 1) mun = xs[0];
    }
    return mun ? { provincia: prov, municipio: mun } : null;
  }
  async function buscarGoogle(me, q) {
    if (!me || me.status !== 'activo' || !GESTION_LUGARES.includes(me.role)) throw new AuthError(403, 'No tienes permiso para esta acción.');
    if (!lugares.activo) throw new AuthError(503, 'La búsqueda en Google Maps no está conectada todavía (falta MAPS_API_KEY).');
    const { provincias, municipios, tipos } = t.division();
    const provincia = q.get('provincia'); const municipio = q.get('municipio'); const tipo = q.get('tipo');
    const todosMun = municipio === 'todos';
    if (!provincias.includes(provincia) || (!todosMun && !municipios[provincia].includes(municipio))) throw new AuthError(422, 'Elige provincia y municipio.');
    if (tipo !== 'farmacia' && tipo !== 'hotel' && !tipos[tipo]) throw new AuthError(422, 'Elige el tipo de establecimiento.');
    let res = []; const texto = (q.get('texto') || '').slice(0, 60);
    // "Todos los municipios": una búsqueda por municipio de la provincia, sin repetir lugares.
    try {
      for (const m of todosMun ? municipios[provincia] : [municipio]) {
        for (const r of await lugares.buscar({ tipo, municipio: m, provincia, texto })) {
          if (res.some((y) => y.placeId === r.placeId)) continue;
          const zg = zonaGoogle(r); // si Google dice que está en otro municipio, se usa ese
          res.push({ ...r, provincia: zg?.provincia ?? provincia, municipio: zg?.municipio ?? m, ...(zg && zg.municipio !== m ? { buscadoEn: m } : {}) });
        }
      }
    } catch (err) { if (!res.length) throw new AuthError(502, err.message); }
    const col = tipo === 'farmacia' ? 'farmacias' : tipo === 'hotel' ? 'hoteles' : 'establecimientos';
    // Ya registrado: el mismo lugar de Google en cualquier municipio, o el mismo nombre en este municipio.
    const todos = await data.list(col);
    const porPlace = new Map(todos.filter((x) => x.placeId).map((x) => [x.placeId, x]));
    const nombres = new Set(todos.map((x) => `${x.municipio}|${sinAcento(x.nombre)}`));
    return { items: res.map((r) => { const x = porPlace.get(r.placeId); return { ...r, registrado: Boolean(x) || nombres.has(`${r.municipio}|${sinAcento(r.nombre)}`), ...(x ? { registradoId: x.id } : {}), ...(x && x.municipio !== r.municipio ? { registradoEn: `${x.municipio}, ${x.provincia}` } : {}) }; }) };
  }
  /** Nombre del lugar en unas coordenadas exactas (para la dirección desde donde sale un representante). */
  async function ubicacionGoogle(me, q) {
    if (!me || me.status !== 'activo' || !GESTION_LUGARES.includes(me.role)) throw new AuthError(403, 'No tienes permiso para esta acción.');
    const c = leerCoordenadas(q.get('lat'), q.get('lng'));
    if (c.error) throw new AuthError(422, c.error, { 'residencia.coordenadas': c.error });
    if (!lugares.activo || typeof lugares.ubicacion !== 'function') return { item: null, ...c, motivo: 'La búsqueda en Google Maps no está conectada; escribe el nombre del lugar.' };
    let x;
    try { x = await lugares.ubicacion(c.lat, c.lng); } catch (err) { return { item: null, ...c, motivo: `${err.message} Escribe el nombre del lugar.` }; }
    const { provincias, municipios } = t.division();
    const base = (s) => sinAcento(s).replace(/^(provincia|municipio)( de)? /, '').replace(/ province$/, '');
    const prov = x?.provincia ? provincias.find((p) => base(p) === base(x.provincia)) ?? null : null;
    const mun = prov && x?.municipio ? municipios[prov].find((m) => base(m) === base(x.municipio)) ?? null : null;
    return { item: x ? { ...x, provincia: prov, municipio: mun } : null, ...c, motivo: x ? null : 'Google no encontró un nombre para ese punto; escríbelo.' };
  }
  /** Ubicación desde un enlace de Google Maps (largo o corto): coordenadas y nombre del lugar. */
  async function enlaceGoogle(me, q) {
    if (!me || me.status !== 'activo' || !GESTION_LUGARES.includes(me.role)) throw new AuthError(403, 'No tienes permiso para esta acción.');
    const texto = String(q.get('url') ?? '').trim().slice(0, 2000);
    const malo = 'Pega un enlace de Google Maps (Compartir → Copiar enlace).';
    let u; try { u = new URL(texto); } catch { throw new AuthError(422, malo, { 'residencia.coordenadas': malo }); }
    if (!esHostGoogle(u.hostname)) throw new AuthError(422, malo, { 'residencia.coordenadas': malo });
    let c = coordsDeEnlace(texto);
    if (!c || c.lat == null || c.aproximado) {
      const fin = await abrirEnlace(texto, enlaceFetch);
      const c2 = fin ? coordsDeEnlace(fin) : null;
      if (c2?.lat != null && (!c2.aproximado || c?.lat == null)) c = c2;
      else if (c2?.nombre && !c?.nombre) c = { ...(c ?? {}), nombre: c2.nombre };
    }
    // Si el enlace solo trae el nombre del lugar (o el centro del mapa), se busca el punto del lugar en Google.
    if ((c?.lat == null || c.aproximado) && c?.nombre && lugares.activo && typeof lugares.coordsDe === 'function') {
      try { const p = await lugares.coordsDe(c.nombre); if (p) c = { ...p, nombre: c.nombre }; } catch { /* se queda lo que haya */ }
    }
    if (c?.lat == null) { const m = 'No pudimos leer la ubicación de ese enlace. Abre el lugar en Google Maps, mantén presionado el punto y copia los números.'; throw new AuthError(422, m, { 'residencia.coordenadas': m }); }
    const sp = new URLSearchParams({ lat: String(c.lat), lng: String(c.lng) });
    return { ...(await ubicacionGoogle(me, sp)), desdeEnlace: true, aproximado: Boolean(c.aproximado) };
  }
  async function agregarGoogle(me, body) {
    if (!me || me.status !== 'activo' || !GESTION_LUGARES.includes(me.role)) throw new AuthError(403, 'No tienes permiso para esta acción.');
    if (!lugares.activo) throw new AuthError(503, 'La búsqueda en Google Maps no está conectada todavía.');
    let d;
    try { d = await lugares.detalle(body.placeId); } catch (err) { throw new AuthError(502, err.message); }
    if (!d) throw new AuthError(404, 'Google no encontró ese lugar.');
    // Se registra en el municipio que dice Google (si lo reconoce), no en el que se buscó.
    const zg = zonaGoogle(d);
    if (zg) body = { ...body, provincia: zg.provincia, municipio: zg.municipio };
    const base = { nombre: d.nombre, provincia: body.provincia, municipio: body.municipio, direccion: d.direccion, telefono: d.telefono, lat: d.lat, lng: d.lng, placeId: d.placeId };
    const tipoF = body.tipo === 'farmacia' ? 'farmacia' : body.tipo === 'hotel' ? 'hotel' : 'establecimiento';
    const item = body.tipo === 'farmacia' ? await c.catalogo.crearFarmacia(me, { nombre: d.nombre, provincia: body.provincia, municipio: body.municipio }, d)
      : body.tipo === 'hotel' ? await hoteles.crear(me, { ...base, calificacion: d.calificacion }, { fuente: 'google' })
      : await t.crearEstablecimiento(me, { ...base, tipo: body.tipo }, { fuente: 'google', verificado: true });
    // Las fotos que trae Google se guardan de una vez.
    if (item?.id) await fotosL.guardar(tipoF, item.id, d.fotos ?? []).catch(() => {});
    return { item };
  }

  const vehiculos = createVehiculos({ fetchImpl: vehiculosFetch });
  const agregados = createVehiculosAgregados({ data, audit: (e) => store.addAudit(e) });
  const ventas = createVentas({ data, audit: (e) => store.addAudit(e), lector: lectorIA, territorio: t, hoy: () => hoyRD(now ? now() : new Date()) });
  const medicos = createMedicos({ data, audit: (e) => store.addAudit(e), lector: lectorIA, users: store });
  const medicosDup = createMedicosDup({ data, audit: (e) => store.addAudit(e) });
  const movimiento = createMovimiento({ data, users: store });
  const kpis = createKpis({ data, users: store, ventaVendedor: (m) => desArt.montoPorLugar(m) });
  const aportes = createAportes({ data, usuarios: store, audit: (e) => store.addAudit(e), hoy: () => hoyRD(now ? now() : new Date()), notificar: (id, m) => n.notificar(id, m), notificarRoles: (r, m) => n.notificarRoles(r, m),
    correoMedico: async (medico, m) => { const email = await banco.correoMedico(medico.id); return email ? n.correoA(email, medico.nombre, m) : { enviado: false }; } });
  const metas = createMetas({ data, users: store, audit: (e) => store.addAudit(e), hoy: () => hoyRD(now ? now() : new Date()) });
  const desTerr = createDesempenoTerritorios({ data, users: store, audit: (e) => store.addAudit(e), hoy: () => hoyRD(now ? now() : new Date()) });
  // Al publicar un reporte se avisa a cada equipo de territorio (en la app) que ya están sus resultados.
  const desRep = createDesempenoReportes({ data, files, audit: (e) => store.addAudit(e), hoy: () => hoyRD(now ? now() : new Date()), notificar: async (r) => {
    const dia = hoyRD(now ? now() : new Date());
    const ids = new Set((await data.list('territorioEquipo', { activo: true })).filter((m) => m.desde <= dia && (!m.hasta || m.hasta >= dia)).map((m) => m.representanteId));
    for (const id of ids) avisar(() => n.notificar(id, { tipo: 'desempeno', titulo: 'Resultados de ventas publicados', texto: `Ya están las ventas de tus territorios${r.resumen?.fecha?.dia ? ` al ${Number(r.resumen.fecha.dia.slice(8))} de ${nombrePeriodo(r.periodo)}` : ` de ${nombrePeriodo(r.periodo)}`}.`, enlace: '#misTerritorios' }));
  } });
  const desRes = createDesempenoResultados({ data, users: store, audit: (e) => store.addAudit(e), territorios: desTerr, hoy: () => hoyRD(now ? now() : new Date()), metasAuto: (p) => metasEtapas.porTerritorio(p) });
  const invZona = createInventarioZona({ data, users: store, audit: (e) => store.addAudit(e), hoy: () => hoyRD(now ? now() : new Date()), notificar: (id, m) => n.notificar(id, m) });
  const proyeccion = createProyeccion({ data, users: store, stockMapa: () => invZona.stockMapa(), hoy: () => hoyRD(now ? now() : new Date()) });
  const sugerencias = createSugerencias({ data, users: store, movimiento, metas, hoy: () => hoyRD(now ? now() : new Date()) });
  const tienda = createTienda({ data, users: store, files, audit: (e) => store.addAudit(e), notificar: (id, m) => n.notificar(id, m), notificarRoles: (r, m) => n.notificarRoles(r, m), ventas, hoy: () => hoyRD(now ? now() : new Date()) });
  const banco = createBanco({ data, users: store, audit: (e) => store.addAudit(e) });
  const reportesF = createReportesFarmacia({ data, users: store, files, audit: (e) => store.addAudit(e), notificar: (id, m) => n.notificar(id, m), cuentaFarmacia: (id) => banco.cuentaFarmacia(id), lineasVenta: (items) => c.lineasVenta(items), lector: lectorIA, now: now ?? (() => new Date()) });
  const altas = createAltaRepresentantes({ store, t, v, data, notificar: (id, msg) => n.notificar(id, msg, { conCorreo: false }) });
  const acceso = createAcceso({ store, altas, data });
  const miProgreso = createMiProgreso({ data, users: store, hoy: () => hoyRD(now ? now() : new Date()) });
  const inicio = createInicio({ data, users: store, v, c, t, kpis, metas, now: now ?? (() => new Date()) });

  // Registro automático desde Google Maps (recorre municipios y guarda lo que falte)
  const barrido = createBarrido({
    data, lugares, now: now ?? (() => new Date()), pausa: barridoPausa ?? 250, aceptar: (tipo, l) => tipo !== 'medico' || pareceMedico(l.nombre), notificar: n.notificar, audit: (e) => store.addAudit(e),
    guardar: (actor, tipo, l0) => { const zg = zonaGoogle(l0); const l = zg ? { ...l0, ...zg } : l0; return guardarConFotos(tipo, l, tipo === 'farmacia'
      ? c.catalogo.crearFarmacia(actor, { nombre: l.nombre, provincia: l.provincia, municipio: l.municipio }, l, { revisado: true })
      : tipo === 'hotel' ? hoteles.crear(actor, l, { fuente: 'google' })
      : tipo === 'medico' ? medicos.registrar(actor, { provincia: l.provincia, municipio: l.municipio }, { fuente: 'google', google: l })
      : t.crearEstablecimiento(actor, { nombre: l.nombre, tipo, provincia: l.provincia, municipio: l.municipio, direccion: l.direccion, telefono: l.telefono, lat: l.lat, lng: l.lng, placeId: l.placeId }, { fuente: 'google', verificado: true })); },
  });
  /** Guarda las fotos de Google del lugar recién creado por el registro automático (los médicos no llevan fotos). */
  async function guardarConFotos(tipo, l, creado) {
    const item = await creado;
    const tf = tipo === 'farmacia' ? 'farmacia' : tipo === 'hotel' ? 'hotel' : tipo === 'medico' ? null : 'establecimiento';
    const id = item?.id ?? item?.item?.id;
    if (tf && id && l.fotos?.length) await fotosL.guardar(tf, id, l.fotos).catch(() => {});
    return item;
  }
  const puedeBarrido = (me) => {
    if (!me || me.status !== 'activo' || !['administrador', 'gerencia'].includes(me.role)) throw new AuthError(403, 'Solo la administración o la gerencia pueden usar el registro automático.');
  };
  function alcanceBarrido(src) {
    const provincia = src.provincia || 'todas'; const municipio = src.municipio || null;
    const { provincias, municipios, tipos } = t.division();
    if (provincia !== 'todas' && !provincias.includes(provincia)) throw new AuthError(422, 'Elige una provincia oficial.');
    if (municipio && (provincia === 'todas' || !municipios[provincia].includes(municipio))) throw new AuthError(422, 'Ese municipio no pertenece a la provincia.');
    if (!['farmacia', 'hotel', 'salud', 'medico'].includes(src.tipo) && !tipos[src.tipo]) throw new AuthError(422, 'Elige el tipo de establecimiento.');
    return { tipo: src.tipo, provincia, municipio };
  }

  const COMPRIMIR_DESDE = 8 * 1024;
  function send(res, status, body, origin, raw) {
    const headers = { 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' };
    if (origin && allowedOrigins.includes(origin)) {
      Object.assign(headers, {
        'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type, authorization',
        'access-control-allow-methods': 'GET, POST, OPTIONS', vary: 'Origin',
      });
    }
    if (raw) { headers['content-type'] = raw.tipo; if (raw.cache) headers['cache-control'] = raw.cache; res.writeHead(status, headers); return res.end(raw.buf); }
    headers['content-type'] = 'application/json; charset=utf-8';
    if (status === 204) { res.writeHead(status, headers); return res.end(); }
    const texto = JSON.stringify(body);
    // Respuestas grandes (listas de recetas, vouchers, pagos) van comprimidas: de 10 MB a menos de 1 MB.
    // Se comprime fuera del hilo principal para no frenar a los demás usuarios.
    if (texto.length >= COMPRIMIR_DESDE && /\bgzip\b/.test(res.aceptaCodificacion ?? '')) {
      return gzip(texto, { level: 5 }, (err, buf) => {
        if (err) { res.writeHead(status, headers); return res.end(texto); }
        res.writeHead(status, { ...headers, 'content-encoding': 'gzip', vary: headers.vary ? `${headers.vary}, Accept-Encoding` : 'Accept-Encoding' });
        res.end(buf);
      });
    }
    res.writeHead(status, headers);
    res.end(texto);
  }

  async function currentUser(req) {
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const s = verifySession(token, sessionSecret);
    if (!s) return null;
    // Modo trabajo: la sesión larga solo vale mientras el modo siga encendido en ese teléfono.
    if (s.mt) { const [c] = await data.list('configuracion', { clave: `modo_trabajo:${s.sub}` }); if (c?.valor?.jti !== s.mt) return null; }
    return store.findUserById(s.sub);
  }

  const salud = createSalud({ data, ahora: now ?? (() => new Date()) });
  const verifCorreo = createVerificacionCorreo({ store, data, correo, secreto: sessionSecret, sitio, ahora: now ?? (() => new Date()) });
  // Seguridad de acceso (20/12/2026): código al correo (opcional) y entrada con Face ID o huella.
  const dosF = createDosFactores({ store, data, correo, secreto: sessionSecret, ahora: now ?? (() => new Date()) });
  const llaves = createLlaves({ data, store, secreto: sessionSecret, origenes: allowedOrigins, rpId: rpDe(allowedOrigins, webauthnRpId), ahora: now ?? (() => new Date()) });
  // Médicos (28/12/2026): la sesión dura 25 horas para tomar fotos de recetas durante el día sin volver a entrar.
  // Los demás, 8 horas. Cualquiera puede cerrar la sesión cuando quiera.
  const HORAS_SESION = (role) => (role === 'medico' ? 25 : 8);
  const sesion = async (u) => ({ user: { ...publico(u), verificarCorreo: false, confirmarCorreo: await verifCorreo.pendiente(u) }, token: signSession({ sub: u.id, role: u.role }, sessionSecret, HORAS_SESION(u.role) * 3600) });
  // Modo trabajo (29/12/2026): médicos y dependientes que cargan vouchers. La sesión dura 7 días en ese teléfono y
  // cada foto se envía sola. Al apagarlo, la sesión larga deja de valer y vuelve la normal.
  const DIAS_MODO_TRABAJO = 7;
  const puedeModoTrabajo = (u) => u?.status === 'activo' && (u.role === 'medico' || (u.role === 'dependiente' && u.position !== 'Encargado'));
  async function modoTrabajo(u, activo) {
    if (!puedeModoTrabajo(u)) throw new AuthError(403, 'El modo trabajo es para médicos y dependientes que cargan vouchers.');
    const clave = `modo_trabajo:${u.id}`; const [c] = await data.list('configuracion', { clave });
    if (activo) {
      const jti = randomUUID(); const hasta = new Date(Date.now() + DIAS_MODO_TRABAJO * 864e5).toISOString();
      if (c) await data.update('configuracion', c.id, { valor: { jti, hasta } }); else await data.insert('configuracion', { clave, valor: { jti, hasta } });
      await store.addAudit({ actorId: u.id, action: 'modo_trabajo_encendido', entity: 'user', entityId: u.id, after: { hasta } });
      return { activo: true, hasta, token: signSession({ sub: u.id, role: u.role, mt: jti }, sessionSecret, DIAS_MODO_TRABAJO * 86400) };
    }
    if (c?.valor?.jti) await data.update('configuracion', c.id, { valor: { jti: null, hasta: null } });
    await store.addAudit({ actorId: u.id, action: 'modo_trabajo_apagado', entity: 'user', entityId: u.id });
    return { activo: false, hasta: null, token: (await sesion(u)).token };
  }
  // [método, patrón, manejador(ctx), { auth, limite }]
  const R = [];
  const ruta = (m, p, h, o = {}) => R.push([m, typeof p === 'string' ? new RegExp(`^${p}$`) : p, h, { auth: true, ...o }]);

  // `archivos`: dónde se guardan las fotos. En producción debe ser "spaces": en disco se pierden en cada despliegue.
  ruta('GET', '/api/health', () => ({ ok: true, archivos: files.constructor.name === 'SpacesFiles' ? 'spaces' : files.constructor.name === 'LocalFiles' ? 'disco' : 'memoria', mapas: Boolean(mapas?.activo), correo: correo?.activo ? { activo: true, region: correo.region ?? null } : { activo: false } }), { auth: false });
  ruta('GET', '/api/auth/options', () => ({ roles: SELF_REGISTERABLE.filter((r) => ['medico', 'dependiente'].includes(r)).map((r) => ({ value: r, label: ROLE_LABELS[r] })), positions: POSITIONS }), { auth: false });
  // Revisión en vivo del correo del registro (al salir del campo). No dice si el correo ya tiene cuenta.
  ruta('POST', '/api/auth/revisar-correo', async ({ body }) => {
    const email = String(body?.email ?? '').trim().toLowerCase().slice(0, 254);
    if (!email || errorCorreo(email)) return { ok: false, mensaje: errorCorreo(email) ?? 'Escribe un correo válido, por ejemplo nombre@dominio.com.', sugerencia: sugerirCorreo(email) };
    const r = await revisarCorreo(email, dominios, { confirmado: body?.correoConfirmado === true });
    return r ? { ok: false, motivo: r.motivo, mensaje: r.mensaje, sugerencia: r.sugerencia ?? null } : { ok: true };
  }, { auth: false });
  // Registro: código al correo antes de crear la cuenta (prueba que el correo existe y es suyo).
  const correoRegistro = async (body) => {
    const email = String(body?.email ?? '').trim().toLowerCase().slice(0, 254);
    if (!email || errorCorreo(email)) throw new AuthError(422, 'Revisa el correo.', { email: errorCorreo(email) ?? 'Escribe un correo válido, por ejemplo nombre@dominio.com.' });
    return email;
  };
  ruta('POST', '/api/auth/registro/codigo', async ({ body }) => {
    const email = await correoRegistro(body);
    const r = await revisarCorreo(email, dominios, { confirmado: body?.correoConfirmado === true });
    if (r) throw new AuthError(422, r.mensaje, { email: r.mensaje, ...(r.sugerencia ? { emailSugerencia: r.sugerencia } : {}) });
    if (await store.findUserByEmail(email)) throw new AuthError(409, 'Ya existe una cuenta con ese correo.', { email: 'Este correo ya está registrado. Inicia sesión.' });
    return verifCorreo.registroEnviar(email, body?.fullName);
  }, { auth: false });
  ruta('POST', '/api/auth/registro/verificar', async ({ body }) => verifCorreo.registroVerificar(await correoRegistro(body), body?.codigo), { auth: false });
  ruta('POST', '/api/auth/register', async ({ body }) => {
    const user = await auth.register(body);
    // Foto opcional (representantes): sale en su ficha de ruta. Si falla, la sube después en Mi cuenta.
    if (body?.foto && user.role === 'representante') await planRuta.fotoRegistro(user.id, body.foto);
    const roles = ['administrador', 'gerencia', 'supervisor'].filter((r) => canApprove(r, user.role));
    if (user.status !== 'activo') {
      avisar(() => n.notificarRoles(roles, { tipo: 'solicitud', titulo: user.role === 'medico' ? 'Nuevo médico por confirmar' : 'Nueva solicitud de cuenta', texto: `${user.fullName} pidió acceso como ${user.role}${user.position ? ` (${user.position})` : ''}${user.role === 'medico' && body?.aporteTipo ? `. Eligió el aporte ${({ anual: 'anual', mensual: 'mensual', rango: 'por rango' })[String(body.aporteTipo).toLowerCase()] ?? ''}` : ''}.`, enlace: '#solicitudes' }));
    } else if (user.role === 'dependiente') {
      avisar(() => n.notificarRoles(roles, { tipo: 'solicitud', titulo: 'Nueva dependiente', texto: `${user.fullName} se registró en ${user.pharmacy}${user.province ? `, ${user.province}` : ''}.`, enlace: '#solicitudes?sec=dependientes' }));
    }
    const message = user.status !== 'activo' ? 'Solicitud recibida. Podrás entrar cuando la gerencia la apruebe; te avisaremos por correo.'
      : user.role === 'dependiente' ? `Tu cuenta ya está activa y ligada a ${user.pharmacy}. Escribe tu contraseña para entrar.` : 'Tu cuenta ya está activa: la gerencia te había pre-registrado. Inicia sesión.';
    return [201, { user, message }];
  }, { auth: false, limite: 2 * 1024 * 1024 }); // con foto de perfil reducida en el navegador
  // Público (registro de dependientes): división territorial y farmacias del catálogo, solo datos de la farmacia.
  ruta('GET', '/api/publico/division', () => { const d = t.division(); return { provincias: d.provincias, municipios: d.municipios }; }, { auth: false });
  // Público (registro de médicos): clínicas, hospitales y consultorios de las provincias y municipios elegidos.
  ruta('GET', '/api/publico/establecimientos', async ({ q }) => {
    const lista = (k) => String(q.get(k) ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const provincias = lista('provincia'); const municipios = lista('municipio');
    if (!provincias.length) throw new AuthError(422, 'Elige al menos una provincia.');
    return { items: (await medicos.lugaresParaRegistro({ provincias, municipios })).slice(0, 800) };
  }, { auth: false });
  // "No encuentro un lugar": se guarda al tocar "Agregar este lugar" (pendiente de validar) y ya sale para el
  // siguiente médico. Público, con tope por dirección para evitar abusos.
  const lugaresPorIp = new Map();
  ruta('POST', '/api/publico/establecimientos', async ({ body, ip }) => {
    const ahora = Date.now(); const k = ip || 'desconocida';
    const hechos = (lugaresPorIp.get(k) ?? []).filter((t) => ahora - t < 3600e3);
    if (hechos.length >= 15) throw new AuthError(429, 'Agregaste muchos lugares seguidos. Espera un rato e intenta de nuevo.');
    const r = await medicos.agregarLugarPublico(body ?? {});
    if (r.nuevo) { hechos.push(ahora); lugaresPorIp.set(k, hechos); }
    return [r.nuevo ? 201 : 200, r];
  }, { auth: false });
  ruta('GET', '/api/publico/especialidades', () => ({ items: medicos.especialidades().filter((x) => x !== 'Por confirmar') }), { auth: false });
  ruta('GET', '/api/publico/farmacias', async ({ q }) => {
    const provincia = q.get('provincia'); const municipio = q.get('municipio'); const texto = String(q.get('q') ?? '').trim();
    if (!provincia || !municipio) throw new AuthError(422, 'Elige la provincia y el municipio.');
    const k = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const xs = (await data.list('farmacias', { municipio })).filter((f) => f.provincia === provincia && !['inactiva', 'inactivo'].includes(f.estado)
      && (!k || `${f.nombre} ${f.sector ?? ''} ${f.direccion ?? ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(k)));
    return { items: xs.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).slice(0, 60).map((f) => ({ id: f.id, nombre: f.nombre, sector: f.sector ?? null, direccion: f.direccion ?? null })), total: xs.length };
  }, { auth: false });
  ruta('POST', '/api/auth/login', async ({ body }) => {
    const user = await auth.login(body.email, body.password);
    // Verificación en 2 pasos: si la activó, todavía no hay sesión; primero el código que llega a su correo.
    const completo = await store.findUserById(user.id);
    if (dosF.pide(completo)) return dosF.iniciar(completo);
    return sesion(user);
  }, { auth: false });
  ruta('POST', '/api/auth/login/codigo', async ({ body }) => sesion(await dosF.confirmar(body?.desafio, body?.codigo)), { auth: false });
  ruta('POST', '/api/auth/login/codigo/reenviar', async ({ body }) => dosF.reenviar(body?.desafio), { auth: false });
  ruta('POST', '/api/auth/dos-factores', async ({ me, body }) => dosF.cambiar(me, body ?? {}));
  // Face ID o huella (llaves de acceso). Entrar: sin sesión. Activar, ver y quitar: con sesión.
  ruta('POST', '/api/auth/llave/opciones', async () => llaves.opcionesEntrada(), { auth: false });
  ruta('POST', '/api/auth/llave/entrar', async ({ body }) => sesion(await llaves.entrar(body ?? {})), { auth: false });
  ruta('GET', '/api/auth/llaves', async ({ me }) => ({ items: await llaves.listar(me), dosFactores: Boolean((await store.findUserById(me.id))?.dosFactores) }));
  ruta('POST', '/api/auth/llaves/opciones', async ({ me }) => llaves.opcionesRegistro(me));
  ruta('POST', '/api/auth/llaves', async ({ me, body, ua }) => [201, { item: await llaves.registrar(me, body ?? {}, ua) }]);
  ruta('POST', /^\/api\/auth\/llaves\/([\w-]+)\/quitar$/, async ({ me, p }) => llaves.quitar(me, p[1]));
  ruta('GET', '/api/auth/me', async ({ me }) => ({ user: { ...publico(me), verificarCorreo: false, confirmarCorreo: await verifCorreo.pendiente(me) } }));
  // Verificación del correo: código de 6 dígitos (vence en 15 min) y bienvenida al confirmarlo.
  ruta('POST', '/api/auth/verificar-correo/enviar', async ({ me }) => verifCorreo.enviar(me));
  // Recuperar la contraseña con un código al correo (sin sesión).
  ruta('POST', '/api/auth/recuperar', async ({ body }) => verifCorreo.recuperarEnviar(body?.email), { auth: false });
  ruta('POST', '/api/auth/recuperar/confirmar', async ({ body }) => verifCorreo.recuperarConfirmar(body ?? {}), { auth: false });
  ruta('POST', '/api/auth/verificar-correo', async ({ me, body }) => verifCorreo.verificar(me, body?.codigo));
  // Personal de FERSUAZ por invitación (27/12/2026).
  const invit = createInvitaciones({ store, data, correo, secreto: sessionSecret, sitio, notificar: (id, msg) => n.notificar(id, msg, { conCorreo: false }), ahora: now ?? (() => new Date()) });
  ruta('GET', '/api/personal', async ({ me }) => invit.listar(me));
  ruta('POST', '/api/personal/invitar', async ({ me, body }) => [201, await invit.crear(me, body ?? {})]);
  ruta('POST', /^\/api\/personal\/invitaciones\/([\w-]+)\/reenviar$/, async ({ me, p }) => invit.reenviar(me, p[1]));
  ruta('POST', /^\/api\/personal\/invitaciones\/([\w-]+)\/anular$/, async ({ me, p }) => invit.anular(me, p[1]));
  ruta('GET', '/api/invitacion', async ({ q }) => invit.ver({ i: q.get('i'), t: q.get('t') }), { auth: false });
  ruta('POST', '/api/invitacion/aceptar', async ({ body }) => invit.aceptar(body ?? {}), { auth: false });
  // Botón "Verificar mi correo" del correo: público, el enlace firmado es la prueba.
  ruta('POST', '/api/auth/verificar-enlace', async ({ body }) => verifCorreo.verificarEnlace(body ?? {}), { auth: false });
  // Correos seguros: la frase secreta que sale en cada correo de FERSUAZ.
  ruta('GET', '/api/auth/correo-seguro', async ({ me }) => { const [f] = await data.list('correosSeguros', { userId: me.id }); return { frase: f?.frase ?? null }; });
  ruta('POST', '/api/auth/correo-seguro', async ({ me, body }) => {
    const [f] = await data.list('correosSeguros', { userId: me.id });
    if (body?.quitar === true) { if (f) await data.remove('correosSeguros', f.id); await store.addAudit({ actorId: me.id, action: 'correo_seguro_quitado', entity: 'user', entityId: me.id }); return { frase: null }; }
    const err = errorFrase(body?.frase);
    if (err) throw new AuthError(422, 'Revisa la frase.', { frase: err });
    const frase = String(body.frase).trim().replace(/\s+/g, ' ');
    if (f) await data.update('correosSeguros', f.id, { frase }); else await data.insert('correosSeguros', { userId: me.id, frase });
    await store.addAudit({ actorId: me.id, action: 'correo_seguro_guardado', entity: 'user', entityId: me.id });
    return { frase };
  });
  ruta('GET', '/api/correo/verificacion', async ({ me }) => { soloAdmin(me); return verifCorreo.estado(); });
  ruta('POST', '/api/correo/verificacion', async ({ me, body }) => { soloAdmin(me); return verifCorreo.activar(me, body?.activa === true); });
  // Cuenta de banco de la dependiente
  ruta('GET', '/api/banco/opciones', () => ({ bancos: Object.entries(BANCOS).map(([value, label]) => ({ value, label })), tipos: Object.entries(TIPOS_CUENTA).map(([value, label]) => ({ value, label })) }));
  ruta('GET', '/api/banco/mia', async ({ me }) => banco.ver(me, me.id));
  ruta('POST', '/api/banco/mia', async ({ me, body }) => ({ item: await banco.guardar(me, me.id, body ?? {}) }));
  ruta('GET', '/api/banco/cuentas', async ({ me }) => ({ items: await banco.listar(me) }));
  // Carga masiva de cuentas de banco (dependientes o médicos): revisar, guardar y plantilla.
  const bancoImp = createBancoImportar({ data, users: store, banco });
  ruta('POST', '/api/banco/importar/revisar', async ({ me, body }) => bancoImp.revisar(me, body ?? {}), { limite: 15 * 1024 * 1024 });
  ruta('POST', '/api/banco/importar/aplicar', async ({ me, body }) => bancoImp.aplicar(me, body ?? {}), { limite: 15 * 1024 * 1024 });
  ruta('GET', '/api/banco/importar/plantilla', async ({ me, q }) => ({ raw: { tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buf: bancoImp.plantilla(me, q.get('para')), cache: 'no-store' } }));
  ruta('GET', /^\/api\/banco\/([\w-]+)$/, async ({ me, p }) => banco.ver(me, p[1]));
  ruta('POST', /^\/api\/banco\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await banco.guardar(me, p[1], body ?? {}) }));
  // Mi cuenta: cada persona corrige su teléfono y su correo.
  ruta('POST', '/api/auth/mis-datos', async ({ me, body }) => {
    const e = {}; const patch = {};
    if (body?.telefono !== undefined) {
      const d = String(body.telefono ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      if (d && !/^(809|829|849)\d{7}$/.test(d)) e.telefono = 'Escribe un teléfono dominicano (809, 829 u 849).';
      else if (d) patch.phone = `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
    }
    if (body?.correo !== undefined && String(body.correo).trim()) {
      const c = String(body.correo).trim().toLowerCase();
      if (errorCorreo(c)) e.correo = errorCorreo(c);
      else {
        const otro = await store.findUserByEmail(c);
        const r = otro ? null : c !== String(me.email ?? '').toLowerCase() ? await revisarCorreo(c, dominios, { confirmado: body?.correoConfirmado === true }) : null;
        if (otro && otro.id !== me.id) e.correo = 'Ese correo ya lo usa otra cuenta.'; else if (r) e.correo = r.mensaje; else patch.email = c;
      }
    }
    // Sexo: el saludo de los correos (Sr./Sra.; en médicos, Dr./Dra., que también queda en su ficha).
    if (body?.sexo !== undefined) { const sx = String(body.sexo ?? '').trim().toUpperCase(); if (!['F', 'M'].includes(sx)) e.sexo = 'Elige femenino o masculino.'; else patch.sexo = sx; }
    // Fecha de nacimiento (opcional): para felicitarle el día de su cumpleaños. Vacía la borra.
    if (body?.fechaNacimiento !== undefined) {
      try { patch.fechaNacimiento = validarFechaNacimiento(body.fechaNacimiento, hoyRD(now ? now() : new Date())); } catch (x) { e.fechaNacimiento = x.message; }
    }
    if (Object.keys(e).length) throw new AuthError(422, 'Revisa los campos marcados.', e);
    const u = Object.keys(patch).length ? await store.updateUser(me.id, patch) : me;
    if (Object.keys(patch).length) await store.addAudit({ actorId: me.id, action: 'mis_datos', entity: 'user', entityId: me.id, before: { phone: me.phone ?? null, email: me.email ?? null, sexo: me.sexo ?? null, fechaNacimiento: me.fechaNacimiento ?? null }, after: patch });
    if (patch.sexo && me.role === 'medico') { const m = await medicos.deCuenta(me.id); if (m) await data.update('medicos', m.id, { tratamiento: tratamientoPorSexo(patch.sexo, true) }); }
    return { item: { fullName: u.fullName, username: u.username ?? null, email: u.email ?? null, phone: u.phone ?? null, sexo: u.sexo ?? null, fechaNacimiento: u.fechaNacimiento ?? null, tratamiento: tratamientoPorSexo(u.sexo, u.role === 'medico') } };
  });
  ruta('POST', '/api/auth/cambiar-clave', async ({ me, body }) => ({ item: await auth.cambiarMiClave(me, body?.actual, body?.nueva, { correo: body?.correo, nombre: body?.nombre }) }));
  // Alta de representantes por el administrador
  /** Envía al representante su usuario, los pasos y el enlace (si tiene correo). Responde cómo quedó el envío. */
  async function correoBienvenida(userId, cred, motivo) {
    const u = await store.findUserById(userId);
    if (!u?.email) return 'sin_correo';
    if (!correo?.activo) return 'no_configurado';
    try {
      const m = bienvenida({ nombre: u.fullName, usuario: cred.usuario, claveTemporal: cred.claveTemporal, claveInicialGlobal: cred.claveInicialGlobal, sitio, motivo, role: u.role });
      await correo.enviar({ para: u.email, asunto: m.asunto, texto: m.texto, html: m.html });
      await store.addAudit({ actorId: userId, action: 'correo_bienvenida', entity: 'user', entityId: userId, after: { motivo } });
      return 'enviado';
    } catch (err) { console.error('correo de bienvenida:', err.message); return 'error'; }
  }
  ruta('POST', '/api/representantes', async ({ me, body }) => {
    const r = await altas.alta(me, body ?? {});
    return [201, { ...r, correoBienvenida: await correoBienvenida(r.representante.id, r, 'alta') }];
  });
  ruta('POST', /^\/api\/representantes\/([\w-]+)\/editar$/, async ({ me, p, body }) => { const r = await altas.editar(me, p[1], body ?? {}); return r.usuario ? { ...r, correoBienvenida: await correoBienvenida(p[1], r, 'nombre') } : r; });
  ruta('POST', /^\/api\/representantes\/([\w-]+)\/baja$/, async ({ me, p, body }) => altas.baja(me, p[1], body?.motivo));
  ruta('POST', /^\/api\/representantes\/([\w-]+)\/reactivar$/, async ({ me, p }) => { const r = await altas.reactivar(me, p[1]); return { ...r, correoBienvenida: await correoBienvenida(p[1], r, 'alta') }; });
  ruta('GET', '/api/representantes/clave-inicial', async ({ me }) => altas.verClaveInicial(me));
  ruta('POST', '/api/representantes/clave-inicial', async ({ me, body }) => altas.guardarClaveInicial(me, body ?? {}));
  ruta('POST', '/api/representantes/importar-paquete', async ({ me, body }) => altas.importarPaquete(me, body ?? {}), { limite: 12 * 1024 * 1024 });
  ruta('GET', '/api/representantes/plan-dias', async ({ me }) => ({ items: await altas.planesDias(me) }));
  ruta('GET', /^\/api\/representantes\/([\w-]+)\/plan-dias$/, async ({ me, p }) => ({ item: await altas.planDias(me, p[1]) }));
  ruta('GET', /^\/api\/representantes\/([\w-]+)\/reemplazo-candidatos$/, async ({ me, p }) => ({ items: await altas.candidatos(me, p[1]) }));
  ruta('POST', /^\/api\/representantes\/([\w-]+)\/reemplazar$/, async ({ me, p, body }) => altas.reemplazar(me, p[1], body ?? {}));
  ruta('GET', '/api/representantes/inactivos', async ({ me }) => {
    if (!['administrador', 'gerencia'].includes(me.role)) throw new AuthError(403, 'Sin permiso.');
    const definitivas = await altas.bajasDefinitivas();
    return { items: (await store.listUsersByStatus('inactivo')).filter((u) => u.role === 'representante' && !definitivas.has(u.id)).map((u) => ({ id: u.id, fullName: u.fullName, position: u.position ?? null, username: u.username ?? null })) };
  });
  ruta('POST', /^\/api\/representantes\/([\w-]+)\/clave$/, async ({ me, p }) => { const r = await altas.restablecerClave(me, p[1]); return { ...r, correoBienvenida: await correoBienvenida(p[1], r, 'clave') }; });
  // Vehículos: rendimiento de FuelEconomy.gov (EPA)
  const soloGestion = (me) => { if (!['administrador', 'gerencia', 'supervisor'].includes(me?.role)) throw new AuthError(403, 'No tienes permiso para esta acción.'); };
  const conVehiculos = async (fn) => { try { return await fn(); } catch (err) { throw new AuthError(err.status ?? 503, err.message, err.fields); } };
  // Si la EPA no responde, igual se muestran los modelos agregados por la gestión.
  const epaOVacio = async (fn, hayLocales) => { try { return await fn(); } catch (err) { if (hayLocales) return []; throw new AuthError(err.status ?? 503, err.message); } };
  ruta('GET', '/api/vehiculos/anios', async ({ me }) => { soloGestion(me); return { items: await conVehiculos(() => vehiculos.anios()) }; });
  ruta('GET', '/api/vehiculos/marcas', async ({ me, q }) => {
    soloGestion(me);
    const locales = [...new Set((await agregados.listar(q.get('anio'))).map((v) => v.marca))];
    const epa = await epaOVacio(() => vehiculos.marcas(q.get('anio')), locales.length);
    const extra = locales.filter((m) => !epa.some((x) => x.toLowerCase() === m.toLowerCase()));
    return { items: [...epa, ...extra].sort((a, b) => a.localeCompare(b, 'es')) };
  });
  ruta('GET', '/api/vehiculos/modelos', async ({ me, q }) => {
    soloGestion(me);
    const locales = await agregados.listar(q.get('anio'), q.get('marca'));
    return { items: await epaOVacio(() => vehiculos.modelos(q.get('anio'), q.get('marca')), locales.length), agregados: locales };
  });
  ruta('GET', '/api/vehiculos/referencia', async ({ me, q }) => {
    soloGestion(me);
    const marca = q.get('marca'); const modelo = q.get('modelo'); const anio = Number(q.get('anio'));
    const norm = (t) => String(t ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    // 1) un modelo ya agregado por la gestión, del año más cercano
    const propios = [];
    for (let d = 0; d <= 8 && !propios.length; d++) for (const a of new Set([anio - d, anio + d])) propios.push(...(await agregados.listar(a, marca)).filter((v) => norm(v.modelo) === norm(modelo)));
    const agregado = propios[0] ? { anio: propios[0].anio, marca: propios[0].marca, modelo: propios[0].modelo, kmPorGalon: propios[0].kmPorGalon, fuente: 'agregado' } : null;
    // 2) el dato oficial de la EPA
    let epa = null; let epaError = null;
    try { epa = await vehiculos.referencia(marca, modelo, anio); } catch (err) { epaError = err.message; }
    return { agregado, epa, epaError };
  });
  ruta('POST', '/api/vehiculos/agregados', async ({ me, body }) => { soloGestion(me); return [201, { item: await conVehiculos(() => agregados.agregar(me, body ?? {})) }]; });
  ruta('GET', '/api/vehiculos/versiones', async ({ me, q }) => { soloGestion(me); return { items: await conVehiculos(() => vehiculos.versiones(q.get('anio'), q.get('marca'), q.get('modelo'))) }; });
  ruta('GET', /^\/api\/vehiculos\/ficha\/(\d+)$/, async ({ me, p }) => { soloGestion(me); return { item: await conVehiculos(() => vehiculos.ficha(p[1])) }; });
  // Panel de inicio por rol
  ruta('GET', '/api/inicio', async ({ me, q }) => recordar(claveDe(me, 'inicio', q), () => inicio.resumen(me, q.get('mes'))));
  ruta('GET', '/api/usuarios/dependientes', async ({ me }) => ({ items: await inicio.dependientes(me) }));
  // Bandeja de recetas: fotos compartidas desde WhatsApp (Atajo del iPhone, app de Android o número de WhatsApp).
  ruta('GET', '/api/bandeja', async ({ me }) => bandeja.listar(me));
  ruta('POST', '/api/bandeja', async ({ me, body }) => [201, await bandeja.subir(me, body?.adjunto, { origen: body?.origen === 'android' ? 'android' : 'web' })], { limite: MAX_BODY_ADJUNTO });
  ruta('GET', /^\/api\/bandeja\/([0-9a-f-]{36})\/foto$/, async ({ me, p }) => bandeja.foto(me, p[1]));
  ruta('POST', '/api/bandeja/quitar', async ({ me, body }) => bandeja.descartar(me, Array.isArray(body?.ids) ? body.ids : []));
  ruta('POST', '/api/bandeja/cargar', async ({ me, body }) => bandeja.cargar(me, body ?? {}), { limite: 256 * 1024 });
  ruta('GET', '/api/bandeja/codigo', async ({ me }) => bandeja.estadoCodigo(me));
  ruta('POST', '/api/bandeja/codigo', async ({ me, body }) => (body?.anular === true ? bandeja.revocarCodigo(me) : bandeja.crearCodigo(me)));
  ruta('GET', '/api/bandeja/atajo-url', async ({ me }) => bandeja.verAtajo(me));
  ruta('POST', '/api/bandeja/atajo-url', async ({ me, body }) => bandeja.ponerAtajo(me, body?.url));
  // Atajo del iPhone: entra con el código personal (Authorization: Bearer fzc_…), nunca con la contraseña.
  ruta('POST', '/api/bandeja/atajo', async ({ headers, body }) => {
    const u = await bandeja.usuarioDeCodigo(headers.authorization);
    if (!u) throw new AuthError(401, 'El código para compartir no es válido o fue anulado. Crea uno nuevo en fersuaz.net → Bandeja de recetas.');
    const adj = body?.adjunto ?? (body?.base64 ? { base64: body.base64, tipo: body.tipo || 'image/jpeg', nombre: body.nombre } : null);
    const r = await bandeja.subir(u, adj, { origen: 'atajo' });
    return [201, { ok: true, repetida: r.repetida, estado: r.item.estado }];
  }, { auth: false, limite: MAX_BODY_ADJUNTO });
  // Número de WhatsApp de FERSUAZ (API oficial de Meta). Apagado hasta configurar WHATSAPP_* en el servidor.
  ruta('GET', '/api/whatsapp/webhook', async ({ q }) => bandeja.waVerificar(q), { auth: false });
  ruta('POST', '/api/whatsapp/webhook', async ({ crudo, headers }) => bandeja.waRecibir(crudo, headers), { auth: false, crudo: true, limite: 1024 * 1024 });
  ruta('GET', '/api/modo-trabajo', async ({ me }) => { const [c] = await data.list('configuracion', { clave: `modo_trabajo:${me.id}` }); return { puede: puedeModoTrabajo(me), activo: Boolean(c?.valor?.jti), hasta: c?.valor?.hasta ?? null }; });
  ruta('POST', '/api/modo-trabajo', async ({ me, body }) => modoTrabajo(me, body?.activo === true));
  ruta('POST', '/api/mi-cargo/encargado', async ({ me }) => ({ item: await inicio.hacermeEncargado(me, { audit: (e) => store.addAudit(e), notificarRoles: (r, m) => n.notificarRoles(r, m) }) }));
  ruta('POST', /^\/api\/usuarios\/([\w-]+)\/cargo$/, async ({ me, p, body }) => ({ item: await inicio.cambiarCargo(me, p[1], String(body?.cargo ?? ''), { audit: (e) => store.addAudit(e), notificar: (id, m) => n.notificar(id, m) }) }));
  // Editar los datos de una dependiente o encargado (28/12/2026): nombre, correo, teléfono y sexo. Solo administración y gerencia.
  ruta('POST', /^\/api\/usuarios\/([\w-]+)\/datos$/, async ({ me, p, body }) => {
    if (!['administrador', 'gerencia'].includes(me.role) || me.status !== 'activo') throw new AuthError(403, 'Solo la administración o la gerencia editan dependientes.');
    const u = await store.findUserById(p[1]);
    if (!u || u.role !== 'dependiente') throw new AuthError(404, 'Esa dependiente no existe.');
    const e = {}; const patch = {};
    if (body?.fullName !== undefined) { const n = normalizeName(body.fullName); if (n.split(' ').filter((x) => x.length > 1).length < 2) e.fullName = 'Escribe nombre y apellido.'; else patch.fullName = n; }
    if (body?.phone !== undefined) { const t = normalizePhone(body.phone); if (t && !/^(\+?1)?(809|829|849)\d{7}$/.test(t)) e.phone = 'Usa un teléfono dominicano de 10 dígitos (809, 829 o 849).'; else if (t) patch.phone = t; }
    if (body?.email !== undefined) {
      const c = String(body.email ?? '').trim().toLowerCase();
      if (c && errorCorreo(c)) e.email = errorCorreo(c);
      else if (c && c !== String(u.email ?? '').toLowerCase()) { const otro = await store.findUserByEmail(c); if (otro && otro.id !== u.id) e.email = 'Ese correo ya es de otra cuenta.'; else patch.email = c; }
    }
    if (body?.sexo !== undefined && body.sexo !== null && body.sexo !== '') { if (!['F', 'M'].includes(body.sexo)) e.sexo = 'Elige femenino o masculino.'; else patch.sexo = body.sexo; }
    if (Object.keys(e).length) throw new AuthError(422, 'Revisa los campos marcados.', e);
    if (!Object.keys(patch).length) return { item: { id: u.id } };
    const antes = Object.fromEntries(Object.keys(patch).map((k) => [k, u[k] ?? null]));
    await store.updateUser(u.id, patch);
    await store.addAudit({ actorId: me.id, action: 'dependiente_editada', entity: 'user', entityId: u.id, before: { ...antes, email: antes.email ? '(antes)' : null }, after: { campos: Object.keys(patch) } });
    return { item: { id: u.id, cambios: Object.keys(patch) } };
  });
  ruta('POST', /^\/api\/usuarios\/([\w-]+)\/farmacia$/, async ({ me, p, body }) => ({ item: await inicio.ligarFarmacia(me, p[1], body?.farmaciaId, (e) => store.addAudit(e)) }));
  ruta('GET', '/api/auth/pending', async ({ me }) => {
    const pend = (await store.listUsersByStatus('pendiente_aprobacion')).map(publico).filter((u) => u.id !== me.id);
    // Médicos: su ficha (especialidad, lugares y el tipo de aporte que eligió) para revisarla antes de aprobar.
    const fichas = pend.some((u) => u.role === 'medico') ? new Map((await data.list('medicos')).filter((m) => m.usuarioId).map((m) => [m.usuarioId, m])) : new Map();
    return { pending: pend.map((u) => { const m = fichas.get(u.id); return m ? { ...u, medico: { id: m.id, especialidad: m.especialidad, lugares: (m.lugares ?? []).map((l) => ({ nombre: l.nombre, municipio: l.municipio, provincia: l.provincia })), aporteSolicitado: m.aporteSolicitado ?? null } } : u; }),
      especialidades: fichas.size ? medicos.especialidades().filter((x) => x !== 'Por confirmar') : undefined };
  });
  ruta('POST', /^\/api\/auth\/requests\/([\w-]+)\/(aprobar|rechazar)$/, async ({ me, p, body }) => {
    const aprobar = p[2] === 'aprobar';
    let cambios = {};
    if (aprobar && body && (body.aporteTipo || body.especialidad || body.nombre)) {
      const r = medicos.validarDecision(body);
      if (r.errores) throw new AuthError(422, 'Revisa los campos marcados.', r.errores);
      cambios = r.datos;
    }
    const user = await auth.decide(me, p[1], aprobar, cambios);
    if (aprobar && cambios.nombre && user.role === 'medico' && cambios.nombre !== user.fullName) await store.updateUser(user.id, { fullName: cambios.nombre });
    if (aprobar && user.role === 'medico') {
      const ficha = await medicos.deCuenta(user.id);
      const tipo = ficha?.aporteConfirmado;
      const NOM = { anual: 'anual', mensual: 'mensual', rango: 'por rango' };
      // Se enlaza en el momento con el aporte confirmado: el médico lo ve en su panel desde que entra.
      const part = tipo ? await aportes.enlazarMedico(ficha, { actorId: me.id }) : null;
      if (tipo) avisar(() => n.notificarRoles(['administrador', 'gerencia'], tipo === 'rango'
        ? { tipo: 'aporte', titulo: 'Médico enlazado al aporte por rango', texto: `${cambios.nombre ?? user.fullName}: aporte por rango activo desde hoy. Sus recetas aprobadas cuentan para el rango del mes.`, enlace: part ? `#aporte?id=${part.id}` : `#aportes?tipo=rango` }
        : { tipo: 'aporte', titulo: 'Completa el aporte del médico', texto: `${cambios.nombre ?? user.fullName}: aporte ${NOM[tipo]} confirmado. Falta poner la fecha de inicio${tipo === 'mensual' ? ', el monto' : ''} y los medicamentos.`, enlace: part ? `#aporte?id=${part.id}` : `#aportes?tipo=${tipo}&agregar=${ficha.id}` }));
    }
    avisar(() => n.notificar(user.id, user.status === 'activo'
      ? { tipo: 'cuenta', titulo: 'Tu cuenta fue aprobada', texto: 'Ya puedes iniciar sesión en FERSUAZ.NET con tu correo y contraseña.' }
      : { tipo: 'cuenta', titulo: 'Tu solicitud no fue aprobada', texto: 'Si crees que es un error, comunícate con tu supervisor o la gerencia.' }));
    return { user };
  });

  // Catálogos
  ruta('GET', '/api/catalogo/medicamentos', async () => ({ items: await c.catalogo.listarMedicamentos() }));
  ruta('POST', '/api/catalogo/medicamentos', async ({ me, body }) => [201, { item: await c.catalogo.crearMedicamento(me, body) }]);
  ruta('GET', '/api/catalogo/margen', async () => c.catalogo.verMargen());
  ruta('POST', '/api/catalogo/margen', async ({ me, body }) => c.catalogo.guardarMargen(me, body ?? {}));
  ruta('POST', /^\/api\/catalogo\/medicamentos\/([^/]+)\/margen$/, async ({ me, body, p }) => ({ item: await c.catalogo.margenProducto(me, p[1], body ?? {}) }));
  ruta('GET', '/api/catalogo/medicamentos/repetidos', async ({ me }) => c.catalogo.repetidosMedicamentos(me));
  ruta('POST', '/api/catalogo/medicamentos/repetidos', async ({ me, body }) => c.catalogo.limpiarRepetidos(me, body ?? {}));
  ruta('POST', /^\/api\/catalogo\/medicamentos\/([\w-]+)\/eliminar$/, async ({ me, p, body }) => ({ item: await c.catalogo.eliminarMedicamento(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/catalogo\/medicamentos\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await c.catalogo.editarMedicamento(me, p[1], body ?? {}) }));
  ruta('GET', '/api/catalogo/farmacias', async () => ({ items: await c.catalogo.listarFarmacias() }));
  ruta('POST', '/api/catalogo/farmacias', async ({ me, body }) => [201, { item: await c.catalogo.crearFarmacia(me, body) }]);
  // Médicos de cada centro: verlos (equipo comercial) y agregarlos o cargarlos de un Excel o PDF (administración y gerencia).
  const centroMed = createCentroMedicos({ data, medicos, audit: (e) => store.addAudit(e) });
  ruta('GET', '/api/establecimientos/medicos/conteos', async ({ me, q }) => { if (!['administrador', 'gerencia', 'supervisor', 'representante'].includes(me.role)) throw new AuthError(403, 'Sin permiso.'); return { items: await centroMed.conteos(String(q.get('ids') ?? '').split(',').filter((x) => /^[\w-]{8,40}$/.test(x)).slice(0, 100)) }; });
  ruta('GET', /^\/api\/establecimientos\/([\w-]+)\/medicos$/, async ({ me, p }) => centroMed.listar(me, p[1]));
  ruta('POST', /^\/api\/establecimientos\/([\w-]+)\/medicos$/, async ({ me, p, body }) => centroMed.agregar(me, p[1], body ?? {}));
  ruta('POST', /^\/api\/establecimientos\/([\w-]+)\/medicos\/leer$/, async ({ me, p, body }) => centroMed.leer(me, p[1], body?.archivo), { limite: 9 * 1024 * 1024 });
  ruta('GET', '/api/catalogo/medicos', async ({ me }) => {
    let items = await medicos.listar();
    // Acceso a la plataforma (solo quien revisa accesos): sin cuenta, activa, esperando aprobación o inactiva.
    if (me.status === 'activo' && ['administrador', 'gerencia', 'supervisor'].includes(me.role)) {
      const cuentas = new Map((await store.listUsers()).map((u) => [u.id, u]));
      items = items.map((m) => { const u = m.usuarioId ? cuentas.get(m.usuarioId) : null; return { ...m, acceso: !u ? 'sin_cuenta' : u.status, accesoLogin: u ? (u.email ?? u.username ?? null) : null }; });
    }
    return { items, especialidades: medicos.especialidades(), iaActiva: medicos.iaActiva() };
  });
  ruta('POST', '/api/catalogo/medicos', async ({ me, body }) => { const r = await medicos.registrar(me, body ?? {}); return [r.accion === 'creado' ? 201 : 200, r]; });
  // Repetidos antes de la ruta con id, para que "repetidos" no se lea como un id de médico.
  ruta('GET', '/api/catalogo/medicos/repetidos', async ({ me }) => medicosDup.listar(me));
  ruta('POST', '/api/catalogo/medicos/repetidos', async ({ me, body }) => medicosDup.unir(me, body ?? {}));
  ruta('POST', '/api/catalogo/medicos/repetidos/separar', async ({ me, body }) => medicosDup.separar(me, body ?? {}));
  ruta('POST', /^\/api\/catalogo\/medicos\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await medicos.editar(me, p[1], body ?? {}) }));
  ruta('GET', '/api/tareas', async ({ me, q }) => recordar(claveDe(me, 'tareas', q), () => sugerencias.tareas(me, { mes: q.get('mes') || undefined })));
  // Aportes a médicos (anual, mensual y rango)
  ruta('GET', '/api/aportes', async ({ me, q }) => aportes.listar(me, { tipo: q.get('tipo') || undefined }));
  // El médico ve sus aportes sin montos (modalidad, estado y metas); su avance está en /api/mi-progreso.
  ruta('GET', '/api/aportes/mios', async ({ me }) => { const r = await aportes.mios(me); return { ...r, items: r.items.map(aporteSinMontos) }; });
  ruta('GET', '/api/mi-progreso', async ({ me }) => miProgreso.ver(me));
  ruta('POST', '/api/medico/aporte/cambio', async ({ me, body }) => aportes.solicitarCambio(me, body ?? {}));
  // Médicos registrados sin aporte, y unir su cuenta con la ficha que ya existía (la del Excel) para no duplicar.
  ruta('GET', '/api/aportes/por-asignar', async ({ me }) => aportes.porAsignar(me));
  ruta('POST', /^\/api\/aportes\/por-asignar\/([\w-]+)\/no-es-el-mismo$/, async ({ me, p, body }) => aportes.noEsElMismo(me, p[1], body?.otroId));
  ruta('POST', /^\/api\/aportes\/por-asignar\/([\w-]+)\/tipo$/, async ({ me, p, body }) => aportes.elegirAportePorAsignar(me, p[1], body?.tipo));
  ruta('POST', /^\/api\/aportes\/por-asignar\/([\w-]+)\/quitar$/, async ({ me, p, body }) => aportes.quitarDePorAsignar(me, p[1], body?.motivo));
  ruta('POST', /^\/api\/aportes\/por-asignar\/([\w-]+)\/devolver$/, async ({ me, p }) => aportes.devolverAPorAsignar(me, p[1]));
  ruta('POST', /^\/api\/aportes\/por-asignar\/cuenta\/([\w-]+)\/ficha$/, async ({ me, p }) => aportes.crearFichaDeCuenta(me, p[1]));
  ruta('POST', /^\/api\/aportes\/por-asignar\/([\w-]+)\/vincular$/, async ({ me, p, body }) => {
    if (!['administrador', 'gerencia'].includes(me.role) || me.status !== 'activo') throw new AuthError(403, 'Solo la administración o la gerencia unen médicos.');
    const reg = await data.get('medicos', p[1]);
    const ex = body?.existenteId ? await data.get('medicos', String(body.existenteId)) : null;
    if (!reg || reg.estado === 'inactivo' || !reg.usuarioId) throw new AuthError(404, 'Ese médico registrado ya no está por asignar.');
    if (!ex || ex.estado === 'inactivo') throw new AuthError(422, 'Elige la ficha con la que se une.', { existenteId: 'Elige la ficha con la que se une.' });
    if (ex.id === reg.id) throw new AuthError(422, 'Elige otra ficha.', { existenteId: 'Es la misma ficha.' });
    const r = await medicosDup.unirUno(me, ex.id, [reg.id], { cerrarVacias: true });
    // Si la ficha que se conserva aún no tiene aporte, se enlaza con el que eligió el médico.
    await medicos.asegurarLugares(await data.get('medicos', ex.id)); // su centro pasa a ser su lugar de trabajo
    const part = await aportes.enlazarMedico(await data.get('medicos', ex.id), { actorId: me.id });
    avisar(() => n.notificar(reg.usuarioId, { tipo: 'aporte', titulo: 'Tu cuenta quedó unida a tu ficha', texto: 'El departamento comercial unió tu cuenta con tu ficha de médico. Ya ves tus aportes y tu historial en el portal.', enlace: '#miPerfilMedico' }));
    return { ...r, conservado: ex.id, participacion: part?.id ?? null };
  });
  ruta('POST', '/api/medico/aporte/cambio/retirar', async ({ me }) => aportes.retirarSolicitud(me));
  ruta('GET', /^\/api\/aportes\/config\/(anual|mensual|rango)$/, async ({ me, p }) => aportes.verConfig(me, p[1]));
  ruta('POST', /^\/api\/aportes\/config\/(anual|mensual|rango)$/, async ({ me, p, body }) => ({ item: await aportes.guardarConfig(me, p[1], body ?? {}) }));
  ruta('POST', '/api/aportes/participaciones', async ({ me, body }) => ({ item: await aportes.guardarParticipacion(me, body ?? {}) }));
  ruta('GET', /^\/api\/aportes\/participaciones\/([\w-]+)$/, async ({ me, p }) => { if (me.role === 'medico') throw new AuthError(403, 'Tu avance está en Mi apoyo.'); return { item: await aportes.detalle(me, p[1]) }; });
  ruta('POST', /^\/api\/aportes\/participaciones\/([\w-]+)\/estado$/, async ({ me, p, body }) => ({ item: await aportes.cambiarEstado(me, p[1], body ?? {}) }));
  ruta('GET', /^\/api\/aportes\/medicos\/([\w-]+)\/banco$/, async ({ me, p }) => banco.verMedico(me, p[1]));
  ruta('POST', '/api/aportes/corte', async ({ me, body }) => ({ item: await aportes.corte(me, body ?? {}) }));
  ruta('POST', '/api/aportes/corte/estimar', async ({ me, body }) => ({ item: await aportes.corte(me, { ...(body ?? {}), aplicar: false }) }));
  ruta('POST', /^\/api\/aportes\/medicos\/([\w-]+)\/banco$/, async ({ me, p, body }) => {
    const item = await banco.guardarMedico(me, p[1], body ?? {});
    // Si la cuenta ya era de una ficha de la base existente, se une a ella (sin duplicar al médico).
    const unida = await medicos.unirPorCuenta(me, p[1]);
    return { item, unidaCon: unida ? { id: unida.id, nombre: unida.nombre } : null };
  });
  ruta('GET', '/api/aportes/bancos', () => ({ bancos: Object.entries(BANCOS_MEDICO).map(([value, label]) => ({ value, label })), tipos: Object.entries(TIPOS_CUENTA).map(([value, label]) => ({ value, label })) }));
  ruta('POST', /^\/api\/aportes\/participaciones\/([\w-]+)\/modalidad$/, async ({ me, p, body }) => aportes.cambiarModalidad(me, p[1], body ?? {}));
  ruta('POST', /^\/api\/aportes\/participaciones\/([\w-]+)\/mensaje$/, async ({ me, p, body }) => aportes.enviarMensaje(me, p[1], body ?? {}));
  ruta('POST', /^\/api\/aportes\/participaciones\/([\w-]+)\/ciclos\/(\d+)\/acuerdo$/, async ({ me, p, body }) => aportes.acordarCiclo(me, p[1], p[2], body ?? {}));
  ruta('POST', /^\/api\/aportes\/participaciones\/([\w-]+)\/pagar$/, async ({ me, p, body }) => ({ item: await aportes.pagar(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/aportes\/(anual|mensual|rango)\/previsualizar$/, async ({ me, p, body }) => aportes.previsualizar(me, p[1], body?.mes, body ?? {}));
  ruta('POST', '/api/aportes/importar', async ({ me, body }) => aportes.importarHistorial(me, body ?? {}), { limite: 24 * 1024 * 1024 });
  ruta('POST', /^\/api\/aportes\/(anual|mensual|rango)\/cerrar$/, async ({ me, p, body }) => ({ item: await aportes.cerrarMes(me, p[1], body?.mes, body ?? {}) }));
  // Reportes pesados: se guardan en memoria hasta que alguien escriba algo en este servidor (o 20 s, por si escribió el otro). Clave por persona, rol y filtros.
  // Un cambio en usuarios (aprobar, ligar farmacia, editar) también renueva la memoria de reportes.
  for (const k of ['createUser', 'updateUser', 'deleteUser', 'setStatus', 'updateStatus']) {
    if (typeof store[k] !== 'function' || store[k].__conVersion) continue;
    const orig = store[k].bind(store);
    store[k] = Object.assign(async (...a) => { try { return await orig(...a); } finally { data.version = (data.version ?? 0) + 1; } }, { __conVersion: true });
  }
  const recordar = crearMemoria({ data });
  const claveDe = (me, nombre, q) => `${nombre}|${me.id}|${me.role}|${me.position ?? ''}|${[...q.entries()].sort().map(([k, v]) => `${k}=${v}`).join('&')}`;
  ruta('GET', '/api/reportes/kpis', async ({ me, q }) => recordar(claveDe(me, 'kpis', q), () => kpis.reporte(me, Object.fromEntries(['desde', 'hasta', 'mes', 'fuente', 'provincia', 'municipio', 'establecimientoId', 'medicoId', 'cargadoPorId', 'farmaciaId', 'medicamentoId'].map((k) => [k, q.get(k) || undefined])))));
  ruta('GET', '/api/reportes/territorio', async ({ me, q }) => recordar(claveDe(me, 'territorio', q), () => movimiento.reporte(me, { mes: q.get('mes'), provincia: q.get('provincia') || undefined })));
  // Proyección de ventas por provincia: recetado vs vendido (vouchers), diaria, semanal, quincenal y mensual.
  ruta('GET', '/api/reportes/territorio/proyeccion', async ({ me, q }) => recordar(claveDe(me, 'proyeccion', q), () => proyeccion.reporte(me, { mes: q.get('mes'), base: q.get('base') || 'mes', provincia: q.get('provincia') || undefined, vendedorId: q.get('vendedor') || undefined })));
  ruta('GET', '/api/metas', async ({ me }) => ({ item: await metas.verConfig(me) }));
  ruta('POST', '/api/metas/posicion', async ({ me, body }) => ({ item: await metas.guardarPosicion(me, body ?? {}) }));
  ruta('POST', '/api/metas/recetas', async ({ me, body }) => ({ item: await metas.activarRecetas(me, body ?? {}) }));
  ruta('POST', /^\/api\/metas\/representante\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await metas.guardarRepresentante(me, p[1], body ?? {}) }));
  ruta('GET', '/api/metas/equipos', async ({ me, q }) => metas.equipos(me, { mes: q.get('mes') || undefined }));
  ruta('POST', /^\/api\/metas\/equipo\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await metas.guardarMetaEquipo(me, p[1], body ?? {}) }));
  ruta('GET', '/api/metas/avance', async ({ me, q }) => metas.avance(me, { mes: q.get('mes') || undefined, representanteId: q.get('representanteId') || undefined }));
  ruta('POST', '/api/medicos/documento/leer', async ({ me, body }) => medicos.leerDocumento(me, body?.archivo), { limite: 9 * 1024 * 1024 });
  ruta('POST', '/api/medicos/documento/confirmar', async ({ me, body }) => medicos.confirmarDocumento(me, body ?? {}), { limite: 4 * 1024 * 1024 });
  ruta('POST', /^\/api\/catalogo\/(farmacias|medicos)\/([\w-]+)\/validar$/, async ({ me, p }) => ({ item: await c.catalogo.validar(me, p[1], p[2]) }));

  // Dependientes: vouchers y comisiones
  ruta('GET', '/api/vouchers', async ({ me, q }) => ({ items: await c.vouchers.listar(me, { estado: q.get('estado') || undefined, dependienteId: q.get('dependienteId') || undefined }) }));
  ruta('GET', '/api/salud/errores', async ({ me }) => {
    if (me.role !== 'administrador' || me.status !== 'activo') throw new AuthError(403, 'Solo la administración.');
    return { items: await salud.errores() };
  });
  ruta('GET', '/api/salud/resumen', async ({ me, q }) => {
    if (me.role !== 'administrador') throw new AuthError(403, 'Solo la administración.');
    return salud.resumen(/^\d{4}-\d{2}-\d{2}$/.test(q.get('dia') ?? '') ? q.get('dia') : hoyRD(now ? now() : new Date()));
  });
  ruta('GET', '/api/vouchers/fuera-periodo', async ({ me }) => c.vouchers.fueraPeriodo(me));
  ruta('POST', '/api/vouchers/fuera-periodo/rechazar', async ({ me }) => c.vouchers.rechazarFueraPeriodo(me));
  ruta('GET', '/api/vouchers/fechas-carga', async ({ me, q }) => c.vouchers.fechasCarga(me, q.get('dependienteId') || undefined));
  ruta('POST', '/api/vouchers', async ({ me, body }) => {
    const item = await c.vouchers.crear(me, body ?? {});
    if (item.dependienteId !== me.id) avisar(() => n.notificar(item.dependienteId, { tipo: 'voucher', titulo: 'Voucher cargado a tu nombre', texto: `${me.fullName} cargó un voucher${item.referencia ? ` (${item.referencia})` : ''} por RD$${item.total.toLocaleString('es-DO', { minimumFractionDigits: 2 })}. Queda en revisión.`, enlace: '#misVouchers' }));
    return [201, { item }];
  }, { limite: 7 * 1024 * 1024 });
  ruta('POST', '/api/fotos/verificar', async ({ me, body }) => c.verificarFotos(me, body ?? {}), { limite: 512 * 1024 });
  ruta('POST', /^\/api\/vouchers\/([\w-]+)\/completar$/, async ({ me, p, body }) => ({ item: await c.vouchers.completar(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/vouchers\/([\w-]+)\/corregir$/, async ({ me, p, body }) => ({ item: await c.vouchers.corregir(me, p[1], body ?? {}) }));
  ruta('POST', '/api/vouchers/decidir', async ({ me, body }) => {
    const r = await c.vouchers.decidirLote(me, body ?? {});
    // A quien los cargó (vendedor, visitador, PVC o promotora): un solo aviso por revisión con cuántos se aprobaron o rechazaron.
    avisar(async () => {
      const porRep = new Map();
      for (const id of r.ids ?? []) { const v = await data.get('vouchers', id); if (v?.registradoPor && v.registradoPor !== v.dependienteId) { if (!porRep.has(v.registradoPor)) porRep.set(v.registradoPor, []); porRep.get(v.registradoPor).push(v); } }
      for (const [repId, vs] of porRep) {
        const ok = vs.filter((v) => v.estado === 'aprobado'); const no = vs.length - ok.length;
        await n.notificar(repId, { tipo: 'voucher', titulo: ok.length && !no ? `Se aprobaron ${ok.length} voucher(s) que cargaste` : !ok.length ? `Se rechazaron ${no} voucher(s) que cargaste` : `Vouchers revisados: ${ok.length} aprobado(s) y ${no} rechazado(s)`,
          texto: `${ok.length ? `Aprobados por RD$${ok.reduce((s2, v) => s2 + Number(v.total || 0), 0).toLocaleString('es-DO', { minimumFractionDigits: 2 })}. ` : ''}${no ? 'Revisa el motivo de los rechazados y corrígelos si se puede.' : 'Gracias por cargarlos a tiempo.'}`, enlace: '#misVouchers' });
      }
    });
    for (const id of r.ids ?? []) avisar(() => invZona.avisoVenta(id)); // venta: aviso al vendedor, visitador y promotora de la zona
    for (const id of r.ids ?? []) {
      avisar(async () => { const item = await data.get('vouchers', id); if (item) await n.notificar(item.dependienteId, { tipo: 'voucher', titulo: item.estado === 'aprobado' ? 'Voucher aprobado' : 'Voucher rechazado', texto: `Tu voucher del ${item.fecha} por RD$${Number(item.total).toLocaleString('es-DO', { minimumFractionDigits: 2 })} fue ${item.estado}${item.motivo ? `: ${item.motivo}` : '.'}${item.corregible ? ' Corrígelo en Mis vouchers antes de que termine el mes; si no, se elimina.' : ''}`, enlace: '#misVouchers' }); });
    }
    return { hechos: r.hechos, errores: r.errores };
  }, { limite: 512 * 1024 });
  ruta('GET', '/api/vouchers/dependientes', async ({ me }) => ({ items: await c.vouchers.dependientesDeZona(me) }));
  ruta('GET', '/api/vouchers/porcentaje', async ({ me, q }) => { sinComision(me); return { item: await c.vouchers.porcentaje(me, q.get('dependienteId')) }; });
  ruta('POST', /^\/api\/vouchers\/([\w-]+)\/(aprobar|rechazar)$/, async ({ me, p, body }) => {
    const item = await c.vouchers.decidir(me, p[1], p[2] === 'aprobar', body?.motivo, { corregible: body?.corregible });
    if (item.estado === 'aprobado') avisar(() => invZona.avisoVenta(item.id));
    if (item.registradoPor && item.registradoPor !== item.dependienteId) avisar(() => n.notificar(item.registradoPor, { tipo: 'voucher', titulo: item.estado === 'aprobado' ? 'Se aprobó un voucher que cargaste' : 'Se rechazó un voucher que cargaste', texto: `Voucher del ${item.fecha} de ${item.farmacia ?? 'la farmacia'} por RD$${Number(item.total).toLocaleString('es-DO', { minimumFractionDigits: 2 })}${item.estado !== 'aprobado' && item.motivo ? `. Motivo: ${item.motivo}` : '.'}`, enlace: '#misVouchers' }));
    avisar(() => n.notificar(item.dependienteId, { tipo: 'voucher', titulo: item.estado === 'aprobado' ? 'Voucher aprobado' : 'Voucher rechazado', texto: `Tu voucher del ${item.fecha}${item.referencia ? ` (${item.referencia})` : ''} por RD$${Number(item.total).toLocaleString('es-DO', { minimumFractionDigits: 2 })} fue ${item.estado}${item.motivo ? `: ${item.motivo}` : '.'}${item.corregible ? ' Corrígelo en Mis vouchers antes de que termine el mes; si no, se elimina.' : ''}`, enlace: '#misVouchers' }));
    return { item };
  });
  // Plan de ruta mensual (tandas mañana y tarde, feriados, km y costos), foto de perfil
  const cfgLeer = async (clave) => (await data.list('configuracion', { clave }))[0]?.valor ?? null;
  const cfgGuardar = async (actor, clave, valor) => {
    const [c] = await data.list('configuracion', { clave });
    const out = c ? await data.update('configuracion', c.id, { valor, actualizadoPor: actor.id }) : await data.insert('configuracion', { clave, valor, actualizadoPor: actor.id });
    await store.addAudit({ actorId: actor.id, action: 'config_actualizada', entity: 'configuracion', entityId: clave, before: c?.valor ?? null, after: valor });
    return out;
  };
  const planRuta = createPlanRuta({ data, users: store, files, audit: (e) => store.addAudit(e), notificar: (id, m) => n.notificar(id, m), mapas, config: cfgLeer, setConfig: cfgGuardar, now: now ?? (() => new Date()) });
  ruta('GET', '/api/planes-ruta', async ({ me, q }) => ({ items: await planRuta.listar(me, q.get('mes')) }));
  ruta('GET', '/api/planes-ruta/feriados', async ({ me }) => ({ items: await planRuta.feriados(me) }));
  ruta('POST', '/api/planes-ruta/feriados', async ({ me, body }) => ({ items: await planRuta.guardarFeriados(me, body?.items) }));
  ruta('GET', '/api/planes-ruta/mio', async ({ me, q }) => ({ item: await planRuta.mio(me, q.get('mes')) }));
  ruta('POST', '/api/planes-ruta/importar', async ({ me, body }) => planRuta.importar(me, body ?? {}), { limite: 15 * 1024 * 1024 });
  ruta('POST', '/api/planes-ruta', async ({ me, body }) => ({ item: await planRuta.guardar(me, body ?? {}) }));
  ruta('GET', /^\/api\/planes-ruta\/([\w-]+)$/, async ({ me, p, q }) => ({ item: await planRuta.ver(me, p[1], q.get('mes')) }));
  ruta('POST', /^\/api\/planes-ruta\/([\w-]+)\/aprobar$/, async ({ me, p }) => ({ item: await planRuta.aprobar(me, p[1]) }));
  ruta('POST', /^\/api\/planes-ruta\/representante\/([\w-]+)\/mantenimiento$/, async ({ me, p, body }) => planRuta.mantenimiento(me, p[1], body ?? {}));
  ruta('GET', '/api/cuenta/foto', async ({ me }) => ({ foto: (await planRuta.fotoDe(me.id))?.clave ?? null }));
  ruta('POST', '/api/cuenta/foto', async ({ me, body }) => planRuta.subirFoto(me, body?.foto, body?.usuarioId || me.id), { limite: 8 * 1024 * 1024 });

  // Panel de finanzas: por pagar (médicos y farmacias), pendientes, pagos, tareas de hoy y trazabilidad
  const finanzas = createFinanzas({ data, store, aportes, reportes: reportesF, notificar: (id, m) => n.notificar(id, m), now: now ?? (() => new Date()) });
  ruta('GET', '/api/finanzas/panel', async ({ me }) => finanzas.panel(me));
  ruta('GET', '/api/finanzas/actividad', async ({ me, q }) => ({ items: await finanzas.actividad(me, { todos: q.get('todos') === '1' }) }));
  ruta('POST', '/api/finanzas/vista', async ({ me, body }) => finanzas.registrarVista(me, body ?? {}));
  // Reporte de pagos (con datos bancarios) y pago de comisiones de dependientes.
  ruta('GET', '/api/finanzas/reporte', async ({ me, q }) => finanzas.reporte(me, { estado: q.get('estado') || 'por_pagar', tipo: q.get('tipo') || 'todos', mes: q.get('mes') || null }));
  ruta('POST', '/api/finanzas/excluidos', async ({ me, body }) => finanzas.excluirDelPago(me, body ?? {}));
  // Lote de pagos: completos y pendientes de cuenta, PDF, Excel y envío a directivos (20/12/2026).
  const reporteLote = createReporteLote({ data, users: store, finanzas, correo, notificar: (id, m, o) => n.notificar(id, m, o), audit: (e) => store.addAudit(e), ahora: now ?? (() => new Date()) });
  ruta('GET', '/api/finanzas/lote', async ({ me }) => { await reporteLote.verConfig(me); return reporteLote.lote(); });
  ruta('GET', /^\/api\/finanzas\/lote\/(pdf|xlsx)$/, async ({ me, p }) => ({ raw: await reporteLote.descargar(me, p[1]) }));
  ruta('GET', '/api/finanzas/lote/envio', async ({ me }) => reporteLote.verConfig(me));
  ruta('POST', '/api/finanzas/lote/envio', async ({ me, body }) => reporteLote.guardarConfig(me, body ?? {}));
  ruta('POST', '/api/finanzas/lote/envio/prueba', async ({ me }) => reporteLote.prueba(me));
  ruta('POST', '/api/finanzas/lote/recordar', async ({ me, body }) => reporteLote.recordar(me, String(body?.clave ?? '')));
  ruta('POST', '/api/finanzas/pagar-lote', async ({ me, body }) => {
    const r = await finanzas.pagarLote(me, body ?? {});
    // Si la lista de directivos lo pidió, también reciben el reporte cuando se registran pagos.
    if (r?.pagados?.length) avisar(async () => { if ((await reporteLote.config()).cuando === 'lote_y_pago') await reporteLote.enviar('pago', { actorId: me.id }); });
    return r;
  });
  ruta('POST', /^\/api\/finanzas\/excluidos\/((?:dependiente|farmacia|medico):[\w-]+)\/devolver$/, async ({ me, p }) => finanzas.devolverAlPago(me, p[1]));
  ruta('POST', /^\/api\/finanzas\/acumulado\/([\w-]+)\/pagar$/, async ({ me, p, body }) => ({ item: await finanzas.pagarAcumulado(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/finanzas\/comisiones\/([\w-]+)\/pagar$/, async ({ me, p, body }) => ({ item: await finanzas.pagarComision(me, p[1], body ?? {}) }));
  // Reportes de ventas de farmacia (FERSUAZ paga el monto aprobado a la farmacia)
  ruta('GET', '/api/reportes-farmacia', async ({ me, q }) => ({ items: await reportesF.listar(me, { estado: q.get('estado') || undefined }) }));
  ruta('POST', '/api/reportes-farmacia', async ({ me, body }) => [201, { item: await reportesF.crear(me, body ?? {}) }], { limite: 40 * 1024 * 1024 });
  ruta('POST', '/api/reportes-farmacia/leer-archivo', async ({ me, body }) => reportesF.leerArchivo(me, body ?? {}), { limite: 15 * 1024 * 1024 });
  ruta('GET', /^\/api\/reportes-farmacia\/([\w-]+)\/leer$/, async ({ me, p }) => reportesF.leerMedicamentos(me, p[1]));
  ruta('POST', /^\/api\/reportes-farmacia\/([\w-]+)\/medicamentos$/, async ({ me, p, body }) => ({ item: await reportesF.guardarMedicamentos(me, p[1], body?.items) }));
  ruta('POST', /^\/api\/reportes-farmacia\/([\w-]+)\/(aprobar|rechazar)$/, async ({ me, p, body }) => ({ item: await reportesF.decidir(me, p[1], { aprobar: p[2] === 'aprobar', monto: body?.monto, motivo: body?.motivo, items: body?.items }) }));
  ruta('GET', /^\/api\/reportes-farmacia\/([\w-]+)\/pago$/, async ({ me, p }) => reportesF.paraPagar(me, p[1]));
  ruta('POST', /^\/api\/reportes-farmacia\/([\w-]+)\/pagar$/, async ({ me, p, body }) => ({ item: await reportesF.pagar(me, p[1], body ?? {}) }));
  ruta('GET', '/api/farmacia/banco', async ({ me, q }) => banco.verFarmacia(me, q.get('farmaciaId') || undefined));
  ruta('POST', '/api/farmacia/banco', async ({ me, body, q }) => ({ item: await banco.guardarFarmacia(me, q.get('farmaciaId') || body?.farmaciaId || undefined, body ?? {}) }));
  ruta('POST', /^\/api\/vouchers\/([\w-]+)\/anular$/, async ({ me, p }) => ({ item: await c.vouchers.anular(me, p[1]) }));
  ruta('GET', '/api/comisiones/config', async ({ me }) => c.comisiones.verConfig(me));
  ruta('POST', '/api/comisiones/config', async ({ me, body }) => ({ item: await c.comisiones.configurar(me, body) }));
  // % de comisión que se paga a las farmacias sobre sus reportes aprobados (por defecto 10 %). Se guarda en cada reporte al aprobarlo.
  ruta('GET', '/api/comisiones/farmacias', async ({ me }) => { if (!['administrador', 'gerencia', 'finanzas', 'supervisor'].includes(me.role)) throw new AuthError(403, 'No tienes permiso.'); return { porcentaje: await reportesF.pctComision() }; });
  ruta('POST', '/api/comisiones/farmacias', async ({ me, body }) => {
    if (!['administrador', 'gerencia', 'finanzas'].includes(me.role)) throw new AuthError(403, 'Solo la administración, la gerencia o finanzas cambian el porcentaje.');
    const pct = Number(String(body?.porcentaje ?? '').replace(',', '.'));
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) throw new AuthError(422, 'Revisa el porcentaje.', { porcentaje: 'Escribe un porcentaje mayor que 0 y hasta 100.' });
    const [x] = await data.list('configuracion', { clave: 'comision_reportes_farmacia' });
    const valor = { porcentaje: Math.round(pct * 100) / 100 };
    if (x) await data.update('configuracion', x.id, { valor, actualizadoPor: me.id }); else await data.insert('configuracion', { clave: 'comision_reportes_farmacia', valor, actualizadoPor: me.id });
    await store.addAudit({ actorId: me.id, action: 'config_actualizada', entity: 'configuracion', entityId: 'comision_reportes_farmacia', before: x?.valor ?? null, after: valor });
    return { porcentaje: valor.porcentaje };
  });
  const sinComision = (me) => { if (me.role === 'dependiente') throw new AuthError(403, 'Tu avance está en Mis meses.'); };
  ruta('GET', '/api/comisiones/resumen', async ({ me, q }) => { sinComision(me); return c.comisiones.resumen(me, q.get('dependienteId') || me.id, q.get('periodo') || undefined); });
  ruta('GET', '/api/comisiones/cierres', async ({ me, q }) => { sinComision(me); return { items: await c.comisiones.listarCierres(me, q.get('dependienteId')) }; });
  ruta('POST', '/api/comisiones/cierres', async ({ me, body }) => {
    const item = await c.comisiones.cerrar(me, body.dependienteId, body.periodo);
    avisar(() => n.notificar(body.dependienteId, { tipo: 'comision', titulo: 'Tus vouchers del período quedaron aprobados', texto: `La gestión revisó tus vouchers del período ${body.periodo}. Te avisaremos cuando el mes esté completo.`, enlace: '#misMeses' }));
    return [201, { item }];
  });
  ruta('GET', '/api/dependientes', async ({ me }) => {
    if (!['administrador', 'gerencia', 'supervisor', 'finanzas'].includes(me.role) || me.status !== 'activo') throw new AuthError(403, 'No tienes permiso para esta acción.');
    return { items: (await store.listUsers()).filter((u) => u.role === 'dependiente' && u.status === 'activo').map(publico) };
  });

  // Promotoras: operativos, recetas, inventario y alertas
  ruta('GET', '/api/operativos', async ({ me, q }) => ({ items: await c.promotoras.listarOperativos(me, { fecha: q.get('fecha') || undefined }) }));
  ruta('POST', '/api/operativos', async ({ me, body }) => {
    // Solo en una provincia y un municipio de su zona (nombres oficiales).
    const z = me.role === 'representante' ? await t.zonaActor(me) : null;
    const b = { ...(body ?? {}) };
    if (z) {
      const prov = provinciaOficial(String(body.provincia)); const mun = prov ? municipioOficial(prov, String(body.municipio ?? '')) : null;
      const e = {};
      if (!prov || !z.provincias.includes(prov)) e.provincia = 'Elige una provincia de tu zona.';
      else if (!mun) e.municipio = 'Elige el municipio.';
      else if ((z.municipios?.[prov] ?? []).length && !z.municipios[prov].includes(mun)) e.municipio = 'Ese municipio no está en tu zona.';
      if (Object.keys(e).length) throw new AuthError(422, 'Revisa los campos marcados.', e);
      b.provincia = prov; b.municipio = mun;
    }
    return [201, { item: await c.promotoras.crearOperativo(me, b) }];
  });
  ruta('GET', '/api/recetas', async ({ me, q }) => ({ items: await c.promotoras.listarRecetas(me, { mes: q.get('mes') || undefined, estado: q.get('estado') || undefined }) }));
  // Calendario de mis recetas con meta diaria (representantes y médicos; la meta solo aplica a representantes).
  ruta('GET', '/api/recetas/calendario', async ({ me, q }) => {
    if (!['representante', 'medico'].includes(me.role)) throw new AuthError(403, 'El calendario es de quien carga sus recetas.');
    const hoy = hoyRD(now ? now() : new Date());
    const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get('mes') ?? '') ? q.get('mes') : hoy.slice(0, 7);
    const recetas = (await c.promotoras.listarRecetas(me, { mes })).filter((r) => r.cargadoPor === me.id || r.promotoraId === me.id);
    let meta = null;
    if (me.role === 'representante') { try { const av = await metas.avance(me, { mes }); meta = av.items?.[0]?.metricas?.find((m) => m.clave === 'recetas')?.meta ?? null; } catch { meta = null; } }
    return calendarioRecetas({ mes, recetas, meta, feriados: await planRuta.feriados(me), hoy });
  });
  // Revisión de recetas (promotoras y médicos): aprobar, rechazar, en lote. Aviso a quien la cargó.
  const avisoReceta = (id) => avisar(async () => {
    const r = await data.get('recetas', id); if (!r) return;
    const est = r.estado === 'aprobada' ? 'aprobada' : 'rechazada';
    await n.notificar(r.cargadoPor ?? r.promotoraId, { tipo: 'receta', titulo: `Receta ${est}`, texto: `Tu receta del ${r.fecha} fue ${est}${r.motivo ? `: ${r.motivo}` : '.'}`, enlace: '#misRecetas' });
    // Al médico de la receta (si tiene cuenta y no la cargó él): queda en su campana; el correo le llega con el resumen del mes.
    const med = r.estado === 'aprobada' && r.medicoId ? await data.get('medicos', r.medicoId) : null;
    if (med?.usuarioId && med.usuarioId !== (r.cargadoPor ?? r.promotoraId)) {
      const lista = (r.items ?? []).map((i) => `${i.medicamento} (${i.forma === 'unidad' ? `${i.unidades} unidad(es)` : `${i.unidades} caja(s)`})`).join(', ');
      await n.notificar(med.usuarioId, { tipo: 'receta', titulo: 'Receta tuya aprobada', texto: `Se registró una receta tuya del ${r.fecha}${lista ? `: ${lista}` : ''}. Cuenta para tus KPI y tus aportes del mes.`, enlace: '#misAportes' }, { conCorreo: false });
    }
  });
  ruta('POST', /^\/api\/recetas\/([\w-]+)\/completar$/, async ({ me, p, body }) => ({ item: await c.promotoras.completarReceta(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/recetas\/([\w-]+)\/(aprobar|rechazar)$/, async ({ me, p, body }) => {
    const item = await c.promotoras.decidirReceta(me, p[1], p[2] === 'aprobar', body?.motivo, { corregible: body?.corregible });
    avisoReceta(item.id); return { item };
  });
  ruta('POST', '/api/recetas/decidir', async ({ me, body }) => {
    const r = await c.promotoras.decidirRecetasLote(me, body ?? {});
    for (const id of r.ids) avisoReceta(id);
    return { hechos: r.hechos, errores: r.errores };
  }, { limite: 512 * 1024 });
  // Médico: su ficha (especialidad y lugares de trabajo)
  // Vacaciones del equipo: cada persona las activa o desactiva; la gerencia ve el conteo por grupo.
  const vacaciones = createVacaciones({ data, users: store, audit: (e) => store.addAudit(e), notificar: (id, m, o) => n.notificar(id, m, o), notificarRoles: (r, m, o) => n.notificarRoles(r, m, o), now: now ?? (() => new Date()) });
  ruta('GET', '/api/vacaciones/mia', async ({ me }) => vacaciones.mia(me));
  ruta('POST', '/api/vacaciones', async ({ me, body }) => vacaciones.activar(me, body ?? {}));
  ruta('POST', '/api/vacaciones/desactivar', async ({ me }) => vacaciones.desactivar(me));
  ruta('GET', '/api/vacaciones/equipo', async ({ me }) => vacaciones.equipo(me));
  ruta('POST', /^\/api\/vacaciones\/([\w-]+)\/recetas$/, async ({ me, p, body }) => vacaciones.permitirRecetas(me, p[1], body ?? {}));
  ruta('POST', /^\/api\/vacaciones\/([\w-]+)\/recetas$/, async ({ me, p, body }) => vacaciones.permitirRecetas(me, p[1], body ?? {}));
  // Tour guiado: cada persona lo pausa o lo reactiva para sí misma.
  const tour = createTour({ data, now: now ?? (() => new Date()) });
  ruta('GET', '/api/tour', async ({ me }) => tour.ver(me));
  ruta('POST', '/api/tour', async ({ me, body }) => tour.guardar(me, body ?? {}));
  // El médico sin tipo de aporte lo elige él mismo (28/12/2026). Si ya tiene uno, el cambio lo hace la gestión.
  ruta('POST', '/api/medico/aporte-tipo', async ({ me, body }) => {
    if (me.role !== 'medico' || me.status !== 'activo') throw new AuthError(403, 'Solo para médicos.');
    const t = String(body?.tipo ?? '').trim().toLowerCase();
    if (!['anual', 'mensual', 'rango'].includes(t)) throw new AuthError(422, 'Revisa el campo marcado.', { tipo: 'Elige anual, mensual o por rango.' });
    let m = await medicos.deCuenta(me.id);
    if (!m) { m = await data.insert('medicos', { nombre: me.fullName, usuarioId: me.id, especialidad: 'Por confirmar', provincia: 'Por confirmar', municipio: 'Por confirmar', estado: 'validado', fuente: 'registro', creadoPor: me.id }); }
    if (m.aporteSolicitado || m.aporteConfirmado) throw new AuthError(409, 'Ya tienes un tipo de aporte. Para cambiarlo, pídelo a la gerencia desde Mi perfil.');
    await data.update('medicos', m.id, { aporteSolicitado: t });
    await store.addAudit({ actorId: me.id, action: 'medico_aporte_elegido', entity: 'medico', entityId: m.id, after: { aporteSolicitado: t } });
    return { tipo: t };
  });
  ruta('GET', '/api/medico/perfil', async ({ me }) => { if (me.role !== 'medico') throw new AuthError(403, 'Solo para médicos.'); const m = await medicos.asegurarLugares(await medicos.deCuenta(me.id)); return { item: m, tratamientoSugerido: m ? tratamientoDe(m) : null, especialidades: medicos.especialidades() }; });
  ruta('POST', '/api/medico/perfil', async ({ me, body }) => {
    const item = await medicos.actualizarMiPerfil(me, body ?? {});
    // Dr. o Dra. también deja el sexo de la cuenta (así todo saludo coincide).
    if (['Dr.', 'Dra.'].includes(body?.tratamiento)) { const sx = body.tratamiento === 'Dra.' ? 'F' : 'M'; if (me.sexo !== sx) await store.updateUser(me.id, { sexo: sx }); }
    return { item };
  });
  ruta('GET', '/api/ventas/estado', async () => ({ ia: ventas.iaActiva() }));
  ruta('POST', '/api/ventas/leer', async ({ me, body }) => ventas.leer(me, body?.archivo), { limite: MAX_BODY_ADJUNTO + 1024 * 1024 });
  ruta('POST', '/api/ventas/confirmar', async ({ me, body }) => [201, await ventas.confirmar(me, body ?? {})], { limite: 4 * 1024 * 1024 });
  ruta('GET', '/api/ventas', async ({ me, q }) => ({ items: await ventas.listar(me, { mes: q.get('mes') || undefined }) }));
  ruta('GET', '/api/pacientes', async ({ me, q }) => (q.get('nombre') != null ? c.promotoras.buscarPacientesPorNombre(me, q.get('nombre')) : c.promotoras.buscarPaciente(me, q.get('telefono'))));
  ruta('POST', '/api/recetas', async ({ me, body }) => [201, await c.promotoras.crearReceta(me, body)], { limite: MAX_BODY_ADJUNTO });
  ruta('POST', '/api/inventario', async ({ me, body }) => [201, { item: await c.promotoras.registrarInventario(me, body) }]);
  // Desempeño Comercial: territorios del reporte de ventas y su equipo. El servidor filtra por el equipo del que pide.
  ruta('GET', '/api/desempeno/territorios', async ({ me }) => desTerr.listar(me));
  ruta('POST', '/api/desempeno/territorios/iniciar', async ({ me }) => desTerr.iniciar(me));
  ruta('GET', /^\/api\/desempeno\/territorios\/([\w-]+)$/, async ({ me, p }) => ({ item: await desTerr.ver(me, p[1]) }));
  ruta('POST', /^\/api\/desempeno\/territorios\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await desTerr.cambiar(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/desempeno\/territorios\/([\w-]+)\/equipo$/, async ({ me, p, body }) => [201, { item: await desTerr.agregar(me, p[1], body ?? {}) }]);
  ruta('POST', /^\/api\/desempeno\/territorios\/([\w-]+)\/equipo\/([\w-]+)\/quitar$/, async ({ me, p, body }) => ({ item: await desTerr.quitar(me, p[1], p[2], body ?? {}) }));
  ruta('POST', /^\/api\/desempeno\/territorios\/([\w-]+)\/equipo\/([\w-]+)\/transferir$/, async ({ me, p, body }) => ({ item: await desTerr.transferir(me, p[1], p[2], body ?? {}) }));
  // Desempeño Comercial: reportes mensuales (Excel o PDF). Cargar y publicar: administración y gerencia.
  ruta('GET', '/api/desempeno/reportes', async ({ me }) => desRep.listar(me));
  ruta('POST', '/api/desempeno/reportes', async ({ me, body }) => [201, { item: await desRep.cargar(me, body ?? {}) }], { limite: 15 * 1024 * 1024 });
  ruta('GET', /^\/api\/desempeno\/reportes\/([\w-]+)$/, async ({ me, p }) => ({ item: await desRep.ver(me, p[1]) }));
  ruta('POST', /^\/api\/desempeno\/reportes\/([\w-]+)\/publicar$/, async ({ me, p }) => ({ item: await desRep.publicar(me, p[1]) }));
  ruta('POST', /^\/api\/desempeno\/reportes\/([\w-]+)\/descartar$/, async ({ me, p }) => ({ item: await desRep.descartar(me, p[1]) }));
  ruta('GET', /^\/api\/desempeno\/reportes\/([\w-]+)\/original$/, async ({ me, p }) => ({ raw: await desRep.original(me, p[1]) }));
  // Desempeño Comercial: metas por período y resultados (filtrados en el servidor por el equipo del que pide).
  ruta('GET', '/api/desempeno/metas', async ({ me, q }) => desRes.verMetas(me, { periodo: q.get('periodo') }));
  ruta('POST', '/api/desempeno/metas', async ({ me, body }) => desRes.guardarMetas(me, body ?? {}));
  // Marketing: campañas, banner del panel, redes sociales y documentos legales
  const mkt = createMarketing({ data, users: store, files, notif: n, audit: (e) => store.addAudit(e), now: now ?? (() => new Date()) });
  ruta('GET', '/api/marketing/campanas', async ({ me }) => mkt.listar(me));
  ruta('POST', '/api/marketing/campanas', async ({ me, body }) => [201, { item: await mkt.guardar(me, null, body) }], { limite: MAX_BODY_ADJUNTO });
  ruta('POST', /^\/api\/marketing\/campanas\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await mkt.guardar(me, p[1], body) }), { limite: MAX_BODY_ADJUNTO });
  ruta('POST', /^\/api\/marketing\/campanas\/([\w-]+)\/enviar$/, async ({ me, p }) => ({ item: await mkt.enviar(me, p[1]) }));
  ruta('POST', /^\/api\/marketing\/campanas\/([\w-]+)\/archivar$/, async ({ me, p }) => mkt.archivar(me, p[1]));
  ruta('GET', /^\/api\/marketing\/campanas\/([\w-]+)$/, async ({ me, p }) => ({ item: await mkt.ver(me, p[1]) }));
  ruta('GET', /^\/api\/marketing\/campanas\/([\w-]+)\/lectura$/, async ({ me, p }) => ({ item: await mkt.lectura(me, p[1]) }));
  ruta('GET', /^\/api\/marketing\/campanas\/([\w-]+)\/banner$/, async ({ me, p }) => ({ raw: await mkt.banner(me, p[1]) }));
  ruta('GET', '/api/marketing/mis-banners', async ({ me }) => mkt.misBanners(me));
  ruta('POST', '/api/marketing/redes', async ({ me, body }) => ({ redes: await mkt.guardarRedes(me, body) }));
  ruta('POST', /^\/api\/marketing\/legal\/(terminos|privacidad)$/, async ({ me, p, body }) => ({ item: await mkt.subirLegal(me, p[1], body) }), { limite: MAX_BODY_ADJUNTO });
  ruta('GET', '/api/publico/redes', async () => ({ redes: await mkt.redes() }), { auth: false });
  ruta('GET', '/api/publico/legal', async () => ({ documentos: await mkt.legales() }), { auth: false });
  ruta('GET', /^\/api\/publico\/legal\/(terminos|privacidad)$/, async ({ p }) => ({ raw: await mkt.documentoLegal(p[1]) }), { auth: false });

  const crTrab = createCronogramasTrabajo({ data, users: store, files, notificaciones: n, audit: (e) => store.addAudit(e), now: now ?? (() => new Date()), hoy: () => hoyRD(now ? now() : new Date()) });
  ruta('GET', '/api/cronogramas-trabajo', async ({ me, q }) => crTrab.listar(me, { tipo: q.get('tipo') || undefined, anio: q.get('anio') || undefined }));
  ruta('POST', '/api/cronogramas-trabajo', async ({ me, body }) => [201, { item: await crTrab.guardar(me, null, body ?? {}) }], { limite: 20 * 1024 * 1024 });
  ruta('GET', '/api/cronogramas-trabajo-equipo', async ({ me }) => crTrab.personas(me));
  ruta('POST', '/api/cronogramas-trabajo/cierres', async ({ me, body }) => [201, { item: await crTrab.planificarCierres(me, body ?? {}) }]);
  ruta('GET', /^\/api\/cronogramas-trabajo\/([\w-]+)$/, async ({ me, p }) => ({ item: await crTrab.ver(me, p[1]) }));
  ruta('POST', /^\/api\/cronogramas-trabajo\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await crTrab.guardar(me, p[1], body ?? {}) }), { limite: 20 * 1024 * 1024 });
  ruta('POST', /^\/api\/cronogramas-trabajo\/([\w-]+)\/visible$/, async ({ me, p, body }) => ({ item: await crTrab.cambiarVisible(me, p[1], body?.visible) }));
  ruta('POST', /^\/api\/cronogramas-trabajo\/([\w-]+)\/archivar$/, async ({ me, p, body }) => ({ item: await crTrab.archivar(me, p[1], body?.archivado !== false) }));
  ruta('POST', /^\/api\/cronogramas-trabajo\/([\w-]+)\/notificar$/, async ({ me, p }) => ({ item: await crTrab.notificar(me, p[1]) }));
  ruta('GET', /^\/api\/cronogramas-trabajo\/([\w-]+)\/documento$/, async ({ me, p }) => ({ raw: await crTrab.documento(me, p[1]) }));
  ruta('GET', /^\/api\/cronogramas-trabajo\/([\w-]+)\/(flyer|pdf)$/, async ({ me, p }) => ({ raw: await crTrab.archivo(me, p[1], p[2]) }));
  // Banner de ventas para directivos: reporte de territorios publicado (bruta − nota de crédito) + pedidos pendientes.
  const banner = createBannerVentas({ data, users: store, files, notificaciones: n, correoActivo: Boolean(correo?.activo), audit: (e) => store.addAudit(e), now: now ?? (() => new Date()) });
  ruta('GET', '/api/banner-ventas', async ({ me, q }) => banner.estado(me, { periodo: q.get('periodo') || undefined }));
  ruta('POST', '/api/banner-ventas', async ({ me, body }) => [201, await banner.actualizar(me, body ?? {})], { limite: 8 * 1024 * 1024 });
  ruta('POST', '/api/banner-ventas/correos', async ({ me, body }) => banner.guardarCorreos(me, body ?? {}));
  ruta('POST', /^\/api\/banner-ventas\/([\w-]+)\/enviar$/, async ({ me, p }) => banner.reenviar(me, p[1]));
  ruta('GET', /^\/api\/banner-ventas\/([\w-]+)\/imagen$/, async ({ me, p }) => ({ raw: await banner.imagen(me, p[1]) }));
  const desArt = createDesempenoArticulos({ data, files, audit: (e) => store.addAudit(e), hoy: () => hoyRD(now ? now() : new Date()) });
  ruta('GET', '/api/desempeno/articulos', async ({ me }) => desArt.listar(me));
  ruta('POST', '/api/desempeno/articulos', async ({ me, body }) => [201, { item: await desArt.cargar(me, body ?? {}) }], { limite: 15 * 1024 * 1024 });
  ruta('POST', '/api/desempeno/articulos/pueblo', async ({ me, body }) => ({ item: await desArt.asignarPueblo(me, body ?? {}) }));
  ruta('POST', '/api/desempeno/articulos/articulo', async ({ me, body }) => ({ item: await desArt.asignarArticulo(me, body ?? {}) }));
  ruta('GET', /^\/api\/desempeno\/articulos\/([\w-]+)$/, async ({ me, p }) => ({ item: await desArt.ver(me, p[1]) }));
  ruta('POST', /^\/api\/desempeno\/articulos\/([\w-]+)\/publicar$/, async ({ me, p }) => ({ item: await desArt.publicar(me, p[1]) }));
  ruta('POST', /^\/api\/desempeno\/articulos\/([\w-]+)\/descartar$/, async ({ me, p }) => ({ item: await desArt.descartar(me, p[1]) }));
  ruta('GET', /^\/api\/desempeno\/articulos\/([\w-]+)\/original$/, async ({ me, p }) => ({ raw: await desArt.original(me, p[1]) }));
  const metasEtapas = createMetasEtapas({ articulos: desArt, data, users: store, audit: (e) => store.addAudit(e), territorios: desTerr, hoy: () => hoyRD(now ? now() : new Date()),
    categoriasAporte: async () => ((await data.list('aporteConfigs', { tipo: 'anual' })).sort((x, y) => Number(y.version) - Number(x.version))[0]?.config?.categorias ?? []) });
  ruta('GET', '/api/metas-etapas', async ({ me }) => metasEtapas.listar(me));
  ruta('POST', '/api/metas-etapas/reglas', async ({ me, body }) => metasEtapas.guardarConfig(me, body ?? {}));
  ruta('POST', /^\/api\/metas-etapas\/representante\/([\w-]+)$/, async ({ me, p, body }) => metasEtapas.guardarRepresentante(me, p[1], body ?? {}));
  ruta('GET', '/api/metas-etapas/vista', async ({ me, q }) => metasEtapas.vista(me, { representanteId: q.get('representante') || undefined, periodo: q.get('periodo') || undefined }));
  ruta('GET', '/api/desempeno/resultados', async ({ me, q }) => desRes.resultados(me, { periodo: q.get('periodo') || undefined, anterior: q.get('anterior') || undefined, modo: q.get('modo') || undefined, desde: q.get('desde') || undefined, hasta: q.get('hasta') || undefined }));
  // Inventario de la zona: lo cuentan la promotora, el visitador, el vendedor y el PVC de la zona; lo bajan los vouchers.
  ruta('GET', '/api/inventario/zona', async ({ me, q }) => invZona.vista(me, { mes: q.get('mes') || undefined, provincia: q.get('provincia') || undefined, municipio: q.get('municipio') || undefined }));
  ruta('POST', '/api/inventario/conteo', async ({ me, body }) => [201, await invZona.contar(me, body ?? {})]);
  ruta('GET', /^\/api\/inventario\/farmacia\/([\w-]+)$/, async ({ me, p }) => invZona.farmacia(me, p[1]));
  ruta('GET', '/api/inventario/farmacias', async ({ me, q }) => invZona.listaConteo(me, { provincia: q.get('provincia') || undefined, municipio: q.get('municipio') || undefined }));
  ruta('GET', '/api/inventario/reposicion', async ({ me, q }) => invZona.reposicion(me, { mes: q.get('mes') || undefined }));
  ruta('GET', '/api/alertas', async ({ me, q }) => recordar(claveDe(me, 'alertas', q), async () => ({ umbral: await c.promotoras.umbral(), items: await c.promotoras.misAlertas(me, q.get('mes') || undefined) })));
  ruta('POST', '/api/alertas/umbral', async ({ me, body }) => ({ item: await c.promotoras.configurarUmbral(me, body.umbral) }));
  ruta('GET', '/api/reportes/recetas', async ({ me, q }) => c.reporteRecetas(me, { mes: q.get('mes'), agrupar: q.get('agrupar') }));

  // Cronogramas (los crea y aprueba el administrador)
  ruta('GET', '/api/cronogramas', async ({ me, q }) => ({ items: await v.listarCronogramas(me, { representanteId: q.get('representanteId') || undefined, mes: q.get('mes') || undefined }) }));
  ruta('POST', '/api/cronogramas', async ({ me, body }) => [201, { items: await v.crearCronograma(me, body) }]);
  ruta('GET', '/api/cronogramas/visitas-por-dia', async ({ me }) => ({ item: await v.verVisitasPorDia(me) }));
  ruta('POST', '/api/cronogramas/visitas-por-dia', async ({ me, body }) => ({ item: await v.guardarVisitasPorDia(me, body ?? {}) }));
  ruta('POST', '/api/cronogramas/propuesta', async ({ me, body }) => ({ item: await v.proponerCronograma(me, body ?? {}) }));
  ruta('POST', '/api/cronogramas/copiar-mes-anterior', async ({ me, body }) => ({ item: await v.copiarMesAnterior(me, body ?? {}) }));
  ruta('GET', '/api/noches-fuera', async ({ me, q }) => v.verNochesFuera(me, q.get('representanteId') || me.id, q.get('mes')));
  ruta('POST', '/api/noches-fuera', async ({ me, body }) => ({ item: await v.planificarNoches(me, body ?? {}) }));
  ruta('POST', '/api/noches-fuera/quitar', async ({ me, body }) => ({ item: await v.quitarNoches(me, body ?? {}) }));
  ruta('POST', /^\/api\/cronogramas\/([\w-]+)\/hotel$/, async ({ me, p, body }) => ({ item: await v.hotelDeCronograma(me, p[1], body ?? {}) }));
  ruta('GET', '/api/viaticos/hotel-referencia', async ({ me }) => ({ item: await v.verReferenciaHotel(me) }));
  ruta('POST', '/api/viaticos/hotel-referencia', async ({ me, body }) => ({ item: await v.guardarReferenciaHotel(me, body ?? {}) }));
  ruta('POST', '/api/cronogramas/lote', async ({ me, body }) => [201, { items: await v.crearCronogramaLote(me, body ?? {}) }]);
  // Hoteles (hospedaje): Google aporta los datos; la administración confirma precio y requisitos
  ruta('GET', '/api/hoteles/requisitos', () => ({ items: Object.entries(REQUISITOS).map(([value, label]) => ({ value, label })) }));
  ruta('GET', '/api/hoteles', async ({ me, q }) => ({ items: await hoteles.listar(me, { provincia: q.get('provincia') || undefined, municipio: q.get('municipio') || undefined }) }));
  ruta('GET', '/api/hoteles/recomendado', async ({ me, q }) => ({ item: await hoteles.recomendado(me, { provincia: q.get('provincia'), municipio: q.get('municipio') || undefined }) }));
  ruta('POST', '/api/hoteles', async ({ me, body }) => [201, { item: await hoteles.crear(me, body ?? {}) }]);
  ruta('POST', '/api/hoteles/lote', async ({ me, body }) => ({ item: await hoteles.estadoLote(me, body?.ids, body?.estado) }));
  ruta('POST', /^\/api\/hoteles\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await hoteles.actualizar(me, p[1], body ?? {}) }));
  // Tope mensual global de combustible / transporte
  ruta('GET', '/api/viaticos/tarifas-publico', async ({ me }) => { if (me?.status !== 'activo') throw new AuthError(403, 'No tienes permiso para esta acción.'); return { item: await v.verTarifasPublico() }; });
  ruta('POST', '/api/viaticos/tarifas-publico', async ({ me, body }) => ({ item: await v.guardarTarifasPublico(me, body ?? {}) }));
  ruta('GET', '/api/viaticos/tope-global', async ({ me }) => { if (me?.status !== 'activo') throw new AuthError(403, 'No tienes permiso para esta acción.'); return { item: { monto: await v.verTopeGlobal() } }; });
  ruta('POST', '/api/viaticos/tope-global', async ({ me, body }) => ({ item: await v.guardarTopeGlobal(me, body?.monto ?? null) }));
  ruta('POST', /^\/api\/cronogramas\/([\w-]+)\/anular$/, async ({ me, p, body }) => ({ item: await v.anularCronograma(me, p[1], body.motivo) }));
  ruta('GET', /^\/api\/cronogramas\/([\w-]+)\/ruta$/, async ({ me, p }) => v.vistaPreviaRuta(me, p[1]));
  // Notificaciones (campana)
  ruta('GET', '/api/notificaciones', async ({ me, q }) => n.listar(me, { limite: q.get('limite') }));
  ruta('POST', '/api/notificaciones/leer-todas', async ({ me }) => n.marcarTodas(me));
  ruta('POST', /^\/api\/notificaciones\/([\w-]+)\/leer$/, async ({ me, p }) => ({ item: await n.marcar(me, p[1]) }));

  // Territorio, establecimientos, zonas, pre-registro e importación
  ruta('GET', '/api/territorio/division', () => t.division(), { auth: false });
  ruta('GET', '/api/territorio/mis-provincias', async ({ me }) => { const z = await t.zonaActor(me); return { items: await t.provinciasDe(me), municipios: z?.municipios ?? null }; });
  ruta('GET', '/api/territorio/establecimientos', async ({ me, q }) => ({ items: await t.listarEstablecimientos(me, { provincia: q.get('provincia') || undefined, municipio: q.get('municipio') || undefined, tipo: q.get('tipo') || undefined, q: q.get('q') || undefined, ver: q.get('ver') || undefined }) }));
  ruta('POST', '/api/territorio/establecimientos/descartar', async ({ me, body }) => ({ item: await t.descartarEstablecimientos(me, body?.ids, body?.motivo) }));
  ruta('POST', /^\/api\/territorio\/establecimientos\/([\w-]+)\/restaurar$/, async ({ me, p }) => ({ item: await t.restaurarEstablecimiento(me, p[1]) }));
  ruta('POST', '/api/territorio/establecimientos', async ({ me, body }) => [201, { item: await t.crearEstablecimiento(me, body) }]);
  ruta('POST', /^\/api\/territorio\/establecimientos\/([\w-]+)\/validar$/, async ({ me, p }) => ({ item: await t.validarEstablecimiento(me, p[1]) }));
  ruta('POST', '/api/territorio/cartera/agregar', async ({ me, body }) => t.carteraAgregar(me, body ?? {}));
  ruta('POST', '/api/territorio/cartera/quitar', async ({ me, body }) => t.carteraQuitar(me, body ?? {}));
  ruta('GET', '/api/territorio/zonas', async ({ me }) => ({ items: await t.listarZonas(me) }));
  ruta('GET', /^\/api\/territorio\/zonas\/([\w-]+)$/, async ({ me, p }) => ({ item: await t.verZona(me, p[1]) }));
  ruta('GET', '/api/territorio/zonas-ocupadas', async ({ me, q }) => ({ items: await t.zonasOcupadas(me, q.get('posicion'), q.get('excluir') || null) }));
  ruta('POST', /^\/api\/territorio\/zonas\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await t.asignarZona(me, p[1], body ?? {}) }));
  ruta('GET', /^\/api\/territorio\/zonas\/([\w-]+)\/lugares$/, async ({ me, p }) => t.lugaresDeZona(me, p[1]));
  ruta('GET', /^\/api\/territorio\/zonas\/([\w-]+)\/cartera$/, async ({ me, p }) => ({ item: await t.verCartera(me, p[1]) }));
  ruta('POST', /^\/api\/territorio\/zonas\/([\w-]+)\/cartera$/, async ({ me, p, body }) => ({ item: await t.guardarCartera(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/territorio\/zonas\/([\w-]+)\/excluidos$/, async ({ me, p, body }) => ({ item: await t.excluirLugares(me, p[1], body ?? {}) }));
  ruta('GET', /^\/api\/territorio\/zonas\/([\w-]+)\/cartera$/, async ({ me, p }) => ({ item: await t.verCartera(me, p[1]) }));
  ruta('POST', /^\/api\/territorio\/zonas\/([\w-]+)\/cartera$/, async ({ me, p, body }) => ({ item: await t.guardarCartera(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/territorio\/zonas\/([\w-]+)\/excluidos$/, async ({ me, p, body }) => ({ item: await t.excluirLugares(me, p[1], body ?? {}) }));
  ruta('GET', '/api/territorio/preregistros', async ({ me }) => ({ items: await t.listarPreregistros(me) }));
  ruta('POST', /^\/api\/territorio\/preregistros\/([\w-]+)\/anular$/, async ({ me, p }) => ({ item: await t.anularPreregistro(me, p[1]) }));
  ruta('POST', /^\/api\/importar\/(medicamentos|farmacias|establecimientos|representantes)$/, async ({ me, p, body }) => t.importar(me, p[1], body), { limite: 12 * 1024 * 1024 });
  ruta('POST', /^\/api\/catalogo\/medicamentos\/([\w-]+)\/precios$/, async ({ me, p, body }) => ({ item: await t.cambiarPrecio(me, p[1], body ?? {}) }));
  ruta('GET', /^\/api\/catalogo\/medicamentos\/([\w-]+)\/precios$/, async ({ me, p }) => ({ items: await t.historialPrecio(me, p[1]) }));
  // Búsqueda en Google Maps (solo gestión, cuesta por consulta)
  ruta('GET', '/api/territorio/google/estado', () => ({ activo: lugares.activo }));
  ruta('GET', '/api/territorio/ubicacion', async ({ me, q }) => ubicacionGoogle(me, q));
  ruta('GET', '/api/territorio/ubicacion-enlace', async ({ me, q }) => enlaceGoogle(me, q));
  ruta('GET', '/api/territorio/google/buscar', async ({ me, q }) => buscarGoogle(me, q));
  ruta('POST', '/api/territorio/google/agregar', async ({ me, body }) => [201, await agregarGoogle(me, body)]);
  ruta('GET', '/api/territorio/google/barrido', async ({ me }) => { puedeBarrido(me); return { item: await barrido.estado() }; });
  ruta('GET', '/api/territorio/google/barrido/estimar', async ({ me, q }) => {
    puedeBarrido(me); const a = alcanceBarrido({ tipo: q.get('tipo'), provincia: q.get('provincia'), municipio: q.get('municipio') });
    return { item: barrido.estimar(a) };
  });
  ruta('POST', '/api/territorio/google/barrido', async ({ me, body }) => {
    puedeBarrido(me);
    if (!lugares.activo) throw new AuthError(503, 'La búsqueda en Google Maps no está conectada todavía (falta MAPS_API_KEY).');
    const a = alcanceBarrido(body ?? {});
    try { return [202, { item: await barrido.iniciar(me, { ...a, continuar: body.continuar === true }) }]; }
    catch (err) { throw new AuthError(err.status ?? 500, err.message); }
  });

  // Rutas y viáticos
  ruta('GET', '/api/viaticos/combustibles', () => ({ items: Object.entries(COMBUSTIBLE_LABEL).map(([value, label]) => ({ value, label })) }));
  ruta('GET', '/api/viaticos/estado', () => ({ mapas: v.mapasActivo() }));
  ruta('POST', '/api/viaticos/calcular-km', async ({ me, body }) => v.calcularKm(me, body));
  ruta('GET', '/api/viaticos/representantes', async ({ me }) => ({ items: await v.listarRepresentantes(me) }));
  ruta('GET', /^\/api\/viaticos\/perfiles\/([\w-]+)$/, async ({ me, p }) => ({ item: await v.verPerfil(me, p[1]) }));
  ruta('POST', /^\/api\/viaticos\/perfiles\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await v.guardarPerfil(me, p[1], body) }));
  ruta('GET', '/api/viaticos/precios', async ({ me }) => ({ items: await v.listarPrecios(me) }));
  // Precios automáticos desde el aviso semanal del MICM
  const puedePrecios = (me) => me?.status === 'activo' && ['administrador', 'gerencia', 'finanzas'].includes(me.role);
  ruta('GET', '/api/viaticos/precios/micm', async ({ me }) => {
    if (me?.status !== 'activo') throw new AuthError(403, 'No tienes permiso para esta acción.');
    const [c] = await data.list('configuracion', { clave: 'micm_estado' });
    return { item: c?.valor ?? null };
  });
  ruta('POST', '/api/viaticos/precios/micm', async ({ me }) => {
    if (!puedePrecios(me)) throw new AuthError(403, 'Solo finanzas o la gerencia actualizan precios.');
    return { item: await actualizarDesdeMicm({ data, audit: (e) => store.addAudit({ ...e, actorId: me.id }), fetchImpl: micmFetch, now: now ?? (() => new Date()) }) };
  });
  ruta('POST', '/api/viaticos/precios', async ({ me, body }) => [201, { item: await v.registrarPrecio(me, body) }]);
  ruta('GET', '/api/viaticos/jornadas', async ({ me, q }) => ({ items: await v.listarJornadas(me, { representanteId: q.get('representanteId') || undefined, mes: q.get('mes') || undefined }) }));
  ruta('POST', '/api/viaticos/jornadas', async ({ me, body }) => [201, { item: await v.crearJornada(me, body) }]);
  ruta('POST', /^\/api\/viaticos\/jornadas\/([\w-]+)\/(realizada|cancelar|hospedaje|visita)$/, async ({ me, p, body }) => ({ item: await v.actualizarJornada(me, p[1], p[2], body) }));
  ruta('GET', '/api/viaticos/presupuesto', async ({ me, q }) => v.verPresupuesto(me, q.get('representanteId') || me.id, q.get('mes')));
  ruta('POST', '/api/viaticos/presupuestos/asignar', async ({ me, body }) => {
    const item = await v.asignarPresupuesto(me, body?.representanteId, body?.mes);
    avisar(() => n.notificar(item.representanteId, { tipo: 'viaticos', titulo: 'Viáticos del mes asignados', texto: `La gerencia asignó tus viáticos de ${item.mes}: RD$${item.montoAprobado.toLocaleString('es-DO', { minimumFractionDigits: 2 })}. Registra tus gastos a medida que cumples tus jornadas.`, enlace: `#presupuesto?mes=${item.mes}` }));
    return [201, { item }];
  });
  ruta('POST', '/api/viaticos/presupuesto/solicitar', async ({ me, body }) => {
    const item = await v.solicitar(me, body.mes);
    avisar(() => n.notificarRoles(['administrador', 'gerencia'], { tipo: 'viaticos', titulo: 'Presupuesto de viáticos por aprobar', texto: `${me.fullName} solicitó el presupuesto de ${item.mes}.`, enlace: `#viatico?rep=${me.id}&mes=${item.mes}` }));
    return { item };
  });
  ruta('GET', /^\/api\/viaticos\/presupuestos\/([\w-]+)$/, async ({ me, p }) => ({ item: await v.presupuestoPorId(me, p[1]) }));
  ruta('POST', /^\/api\/viaticos\/presupuestos\/([\w-]+)\/(aprobar|rechazar)$/, async ({ me, p, body }) => {
    const item = await v.decidirPresupuesto(me, p[1], p[2] === 'aprobar', body);
    avisar(() => n.notificar(item.representanteId, { tipo: 'viaticos', titulo: item.estado === 'aprobado' ? 'Viáticos aprobados' : 'Viáticos rechazados', texto: item.estado === 'aprobado' ? `Tu presupuesto de ${item.mes} fue aprobado.` : `Tu presupuesto de ${item.mes} fue rechazado: ${item.motivo}`, enlace: `#presupuesto?mes=${item.mes}` }));
    if (item.estado === 'aprobado') avisar(() => n.notificarRoles(['finanzas'], { tipo: 'viaticos', titulo: 'Viáticos por desembolsar', texto: `El presupuesto de ${item.mes} está aprobado y espera desembolso.`, enlace: `#viatico?rep=${item.representanteId}&mes=${item.mes}` }));
    return { item };
  });
  ruta('POST', /^\/api\/viaticos\/presupuestos\/([\w-]+)\/desembolsos$/, async ({ me, p, body }) => {
    const item = await v.desembolsar(me, p[1], body);
    avisar(() => n.notificar(item.representanteId, { tipo: 'viaticos', titulo: 'Desembolso registrado', texto: `Finanzas registró un desembolso de tus viáticos de ${item.mes}.`, enlace: `#presupuesto?mes=${item.mes}` }));
    return { item };
  });
  ruta('POST', /^\/api\/viaticos\/presupuestos\/([\w-]+)\/gastos$/, async ({ me, p, body }) => [201, { item: await v.reportarGasto(me, p[1], body) }], { limite: MAX_BODY_ADJUNTO });
  ruta('POST', /^\/api\/viaticos\/presupuestos\/([\w-]+)\/gastos\/([\w-]+)\/(aceptar|rechazar)$/, async ({ me, p, body }) => ({ item: await v.revisarGasto(me, p[1], p[2], p[3] === 'aceptar', body.motivo) }));
  ruta('POST', /^\/api\/viaticos\/presupuestos\/([\w-]+)\/liquidar$/, async ({ me, p }) => ({ item: await v.liquidar(me, p[1]) }));
  ruta('GET', '/api/viaticos/consolidado', async ({ me, q }) => v.consolidado(me, q.get('mes')));

  // ---------------------------------------------------------------- tienda para farmacias
  ruta('GET', '/api/tienda/productos', async ({ me }) => ({ items: await tienda.productos(me), conPrecio: Boolean(me) }), { auth: 'opcional' });
  ruta('GET', /^\/api\/tienda\/productos\/([\w-]+)$/, async ({ me, p }) => ({ item: await tienda.producto(me, p[1]), conPrecio: Boolean(me) }), { auth: 'opcional' });
  ruta('GET', /^\/api\/tienda\/imagen\/([\w.-]+)$/, async ({ p }) => ({ raw: await tienda.imagen(p[1]) }), { auth: false });
  ruta('GET', '/api/tienda/admin', async ({ me }) => ({ items: await tienda.fichaAdmin(me), fotosSitio: tienda.fotosSitio() }));
  ruta('POST', /^\/api\/tienda\/admin\/([\w-]+)$/, async ({ me, p, body }) => ({ item: await tienda.editarProducto(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/tienda\/admin\/([\w-]+)\/foto$/, async ({ me, p, body }) => ({ item: await tienda.agregarFoto(me, p[1], body?.foto) }), { limite: 8 * 1024 * 1024 });
  ruta('GET', '/api/pedidos', async ({ me, q }) => ({ items: await tienda.listarPedidos(me, { estado: q.get('estado') || undefined }), pagos: tienda.PAGOS, estados: tienda.ESTADOS }));
  ruta('POST', '/api/pedidos', async ({ me, body }) => [201, { item: await tienda.crearPedido(me, body ?? {}) }], { limite: 8 * 1024 * 1024 });
  ruta('POST', /^\/api\/pedidos\/([\w-]+)\/estado$/, async ({ me, p, body }) => ({ item: await tienda.cambiarEstado(me, p[1], body ?? {}) }));
  ruta('POST', /^\/api\/pedidos\/([\w-]+)\/comprobante$/, async ({ me, p, body }) => ({ item: await tienda.subirComprobante(me, p[1], body?.comprobante) }), { limite: 8 * 1024 * 1024 });

  // Fotos de Google Maps de los lugares registrados (públicas, como en Google; la clave queda en el servidor).
  // Buscador general: cada fuente usa la misma función (y permisos) de su pantalla.
  const buscador = createBuscador({
    medicamentos: () => c.catalogo.listarMedicamentos(),
    farmacias: () => c.catalogo.listarFarmacias(),
    medicos: () => medicos.listar(),
    establecimientos: (me) => t.listarEstablecimientos(me, {}),
    representantes: (me) => v.listarRepresentantes(me),
    territorios: (me) => desTerr.listar(me),
    aportes: (me) => aportes.listar(me, {}),
    reportesFarmacia: (me) => reportesF.listar(me, {}),
    vouchers: (me) => c.vouchers.listar(me, {}),
    recetas: (me) => c.promotoras.listarRecetas(me, {}),
    hoteles: (me) => hoteles.listar(me, {}),
    pedidos: (me) => tienda.listarPedidos(me, {}),
  });
  // Correos programados (pendientes semanales y resumen diario de médicos) y estado del correo para la administración.
  // Calendario corporativo 2026-2027: se carga una vez (sin duplicar ni pisar lo editado) y avisa a la gestión.
  const calendario = createCalendario({ data, users: store, audit: (e) => store.addAudit(e), notificar: (id, m, o) => n.notificar(id, m, o), hoy: () => hoyRD(now ? now() : new Date()) });
  ruta('GET', '/api/calendario', async ({ me, q }) => calendario.listar(me, Object.fromEntries(q)));
  ruta('POST', '/api/calendario/aprobar-lote', async ({ me, body }) => calendario.aprobarLote(me, body ?? {}));
  ruta('GET', /^\/api\/calendario\/([\w-]+)$/, async ({ me, p }) => calendario.detalle(me, p[1]));
  ruta('POST', /^\/api\/calendario\/([\w-]+)$/, async ({ me, p, body }) => calendario.actualizar(me, p[1], body ?? {}));
  ruta('POST', /^\/api\/calendario\/([\w-]+)\/estado$/, async ({ me, p, body }) => calendario.cambiarEstado(me, p[1], body ?? {}));
  ruta('POST', /^\/api\/calendario\/([\w-]+)\/comentarios$/, async ({ me, p, body }) => calendario.comentar(me, p[1], body ?? {}));
  const cumpleanos = createCumpleanos({ data, users: store, notificar: (id, m, o) => n.notificar(id, m, o), notificarRoles: (r, m) => n.notificarRoles(r, m), audit: (e) => store.addAudit(e), hoy: () => hoyRD(now ? now() : new Date()) });
  ruta('GET', '/api/cumpleanos', async ({ me, q }) => cumpleanos.listar(me, { dias: q.get('dias') || undefined }));
  ruta('POST', /^\/api\/cumpleanos\/([\w-]+)\/obsequio$/, async ({ me, p, body }) => cumpleanos.registrarObsequio(me, p[1], body ?? {}));
  const closeUpAutoRef = {};
  const recordatorios = createRecordatorios({ closeUpAuto: closeUpAutoRef, inventario: invZona, cumpleanos, calendario, cierres: crTrab, vouchers: process.env.VOUCHERS_AUTO === 'off' ? null : c.vouchers, pagos: finanzas, envioLote: () => reporteLote.enviar('lote'), salud, correoPendiente: (u) => verifCorreo.pendiente(u), data, users: store, notificar: (id, m, o) => n.notificar(id, m, o), notificarRoles: (r, m, o) => n.notificarRoles(r, m, o), hoy: () => hoyRD(now ? now() : new Date()), ahora: now ?? (() => new Date()) });
  const soloAdmin = (me) => { if (!['administrador', 'gerencia'].includes(me.role)) throw new AuthError(403, 'Solo la administración o la gerencia ven el estado del correo.'); };
  ruta('GET', '/api/correo/estado', async ({ me }) => { soloAdmin(me); return n.estado(); });
  ruta('POST', '/api/correo/prueba', async ({ me }) => { soloAdmin(me); if (!correo?.activo) throw new AuthError(409, 'El correo todavía no está configurado (faltan las claves de Amazon SES).'); if (!me.email) throw new AuthError(409, 'Tu cuenta no tiene correo.'); try { await correo.enviar({ para: me.email, ...(() => { const pl = plantilla({ nombre: me.fullName.split(' ')[0], titulo: 'Correo de prueba', texto: 'Si lees esto, Amazon SES ya envía los correos de FERSUAZ.NET.', enlace: null, sitio }); return { asunto: 'FERSUAZ · Correo de prueba', texto: pl.texto, html: pl.html }; })() }); } catch (e) { throw new AuthError(409, explicarSes(e.message, me.email)); } return { enviado: true, para: me.email }; });
  ruta('POST', '/api/correo/recordatorios', async ({ me, body }) => { soloAdmin(me); return body?.tipo === 'medicos' ? recordatorios.resumenMedicos(String(body?.fecha ?? '')) : recordatorios.pendientesSemanal(); });
  // Close Up (se actualiza el 18 de cada mes): la gestión registra el % de prescripción por categoría y se lo envía al médico.
  const closeUp = createCloseUp({ data, users: store, notificar: (id, m) => n.notificar(id, m), audit: (e) => store.addAudit(e),
    configAnual: async () => (await data.list('aporteConfigs', { tipo: 'anual' })).sort((x, y) => Number(y.version) - Number(x.version))[0] ?? null });
  ruta('GET', '/api/closeup', async ({ me, q }) => closeUp.listar(me, q.get('mes') || hoyRD(now ? now() : new Date()).slice(0, 7)));
  ruta('POST', '/api/closeup', async ({ me, body }) => closeUp.guardar(me, body ?? {}));
  ruta('POST', /^\/api\/closeup\/([\w-]+)\/enviar$/, async ({ me, p }) => closeUp.enviarReporte(me, p[1]));
  ruta('GET', '/api/medico/closeup', async ({ me }) => closeUp.mios(me));
  ruta('GET', '/api/medico/prescripciones', async ({ me }) => closeUp.prescripciones(me));
  // Archivo completo de Close-Up: vista previa (emparejar por matrícula o nombre) y aplicar (guarda matrículas que faltan).
  const closeUpCarga = createCloseUpCarga({ data, audit: (e) => store.addAudit(e) });
  ruta('POST', '/api/closeup/cargas', async ({ me, body }) => closeUpCarga.cargar(me, body ?? {}), { limite: 64 * 1024 * 1024 });
  ruta('GET', '/api/closeup/cargas', async ({ me }) => closeUpCarga.historial(me));
  ruta('GET', /^\/api\/closeup\/cargas\/([\w-]+)$/, async ({ me, p }) => closeUpCarga.ver(me, p[1]));
  ruta('POST', /^\/api\/closeup\/cargas\/([\w-]+)\/aplicar$/, async ({ me, p, body }) => {
    const r = await closeUpCarga.aplicar(me, p[1], body ?? {});
    // Al aplicar, el Close Up del mes de cada médico del programa se llena solo (guardado, sin enviar).
    const llenado = await cuAuto.llenar(me).catch((e) => ({ error: e.message }));
    return { ...r, llenado };
  });
  // Instituciones y médicos prescriptores (última carga aplicada). Las instituciones y los prescriptores no reciben aporte.
  const cuVistas = createCloseUpVistas({ data, vigente: () => closeUpCarga.vigente() });
  // Close Up automático: llena el reporte del mes de cada médico del programa con el último archivo aplicado.
  const cuAuto = createCloseUpAuto({ data, vigente: () => closeUpCarga.vigente(), audit: (e) => store.addAudit(e), notificarRoles: (r, m) => n.notificarRoles(r, m),
    configAnual: async () => (await data.list('aporteConfigs', { tipo: 'anual' })).sort((x, y) => Number(y.version) - Number(x.version))[0] ?? null });
  closeUpAutoRef.llenar = (actor, o) => cuAuto.llenar(actor, o);
  ruta('POST', '/api/closeup/llenar-desde-archivo', async ({ me }) => cuAuto.llenar(me));
  ruta('GET', '/api/instituciones', async ({ me }) => cuVistas.instituciones(me));
  ruta('GET', /^\/api\/instituciones\/([\w:%.-]+)$/, async ({ me, p }) => cuVistas.institucion(me, decodeURIComponent(p[1])));
  ruta('GET', '/api/prescriptores', async ({ me }) => cuVistas.prescriptores(me));
  ruta('GET', /^\/api\/prescriptores\/([\w:%.-]+)$/, async ({ me, p }) => cuVistas.prescriptor(me, decodeURIComponent(p[1])));
  ruta('GET', '/api/closeup/mercados', async ({ me }) => cuVistas.mercados(me));
  ruta('POST', '/api/closeup/mercados', async ({ me, body }) => cuVistas.guardarMercado(me, body ?? {}));
  // Servicio al cliente: tickets de todos los usuarios; la administración y la gerencia los atienden.
  const soporte = createSoporte({ data, users: store, files, audit: (e) => store.addAudit(e), notificar: (id, m) => n.notificar(id, m), notificarRoles: (r, m) => n.notificarRoles(r, m), now: now ?? (() => new Date()) });
  ruta('GET', '/api/soporte', async ({ me, q }) => soporte.listar(me, { estado: q.get('estado') || undefined, rol: q.get('rol') || undefined, posicion: q.get('posicion') || undefined }));
  ruta('POST', '/api/soporte', async ({ me, body }) => ({ item: await soporte.crear(me, body ?? {}) }), { limite: 8 * 1024 * 1024 });
  ruta('GET', /^\/api\/soporte\/([\w-]+)$/, async ({ me, p }) => ({ item: await soporte.ver(me, p[1]) }));
  ruta('POST', /^\/api\/soporte\/([\w-]+)\/responder$/, async ({ me, p, body }) => ({ item: await soporte.responder(me, p[1], body ?? {}) }), { limite: 8 * 1024 * 1024 });
  ruta('POST', /^\/api\/soporte\/([\w-]+)\/estado$/, async ({ me, p, body }) => ({ item: await soporte.cambiarEstado(me, p[1], body?.estado) }));
  // Revisar por qué alguien no puede entrar, y restablecer su contraseña.
  ruta('GET', '/api/usuarios/acceso', async ({ me, q }) => acceso.revisar(me, q.get('login') ?? ''));
  const cuentasPrueba = createCuentasPrueba({ data, store, audit: (e) => store.addAudit(e) });
  ruta('GET', '/api/usuarios/prueba', async ({ me, q }) => cuentasPrueba.buscar(me, q.get('correo') ?? ''));
  ruta('POST', '/api/usuarios/prueba/eliminar', async ({ me, body }) => cuentasPrueba.eliminar(me, body ?? {}));
  ruta('POST', /^\/api\/usuarios\/([\w-]+)\/restablecer-clave$/, async ({ me, p }) => { const r = await acceso.restablecer(me, p[1]); return { ...r, correoBienvenida: await correoBienvenida(p[1], { ...r, usuario: r.entraCon }, 'clave') }; });
  ruta('GET', '/api/buscar', async ({ me, q }) => buscador.buscar(me, q.get('q') ?? ''));
  ruta('GET', '/api/lugares/foto', async ({ q }) => { const img = await fotosL.imagen(q.get('n'), q.get('w')); return { raw: { ...img, cache: 'public, max-age=86400' } }; }, { auth: false });
  ruta('POST', '/api/lugares/fotos/traer', async ({ me, body }) => ({ item: await fotosL.traer(me, body ?? {}) }));
  ruta('GET', /^\/api\/adjuntos\/([\w.-]+)$/, async ({ me, p }) => {
    const f = await files.get(p[1]);
    const gestion = ['administrador', 'gerencia', 'supervisor', 'finanzas'].includes(me.role) && me.status === 'activo';
    if (!f || (!gestion && f.ownerId !== me.id)) throw new AuthError(404, 'Archivo no encontrado.');
    return { raw: f };
  });

  // Todo médico activo trabaja sin esperar su ficha: si no tiene, se le crea una provisional (datos "Por confirmar")
  // la primera vez que entra, y se avisa a la gerencia para completarla o unirla a una ficha que ya exista.
  const conFicha = new Set();
  async function asegurarFichaMedico(me) {
    if (me?.role !== 'medico' || me.status !== 'activo' || conFicha.has(me.id)) return;
    const ya = (await data.list('medicos')).some((m) => m.usuarioId === me.id);
    if (!ya) {
      const m = await data.insert('medicos', { nombre: me.fullName, usuarioId: me.id, especialidad: POR_CONFIRMAR, provincia: POR_CONFIRMAR, municipio: POR_CONFIRMAR, estado: 'validado', fuente: 'registro', lugares: [] });
      await store.addAudit({ actorId: me.id, action: 'medico_ficha_automatica', entity: 'medico', entityId: m.id, after: { usuarioId: me.id, nombre: me.fullName } });
      try { await n.notificarRoles(['administrador', 'gerencia'], { tipo: 'medico', titulo: 'Ficha de médico creada automáticamente', texto: `${me.fullName} entró sin ficha y se le creó una provisional para que pueda trabajar. Complétala (especialidad y lugar) o únela a su ficha si ya existía.`, enlace: `#catalogo?ver=medicos&q=${encodeURIComponent(me.fullName)}` }, { conCorreo: false }); } catch (e) { console.error('Aviso de ficha automática:', e.message); }
    }
    conFicha.add(me.id);
  }

  const manejador = async (req, res) => {
    // Consultas lentas (más de 1.5 s) quedan en el registro del servidor para encontrarlas a tiempo. Sin datos personales.
    const t0 = Date.now();
    res.once('finish', () => { const ms = Date.now() - t0; if (ms > 1500) console.warn(`Lento: ${req.method} ${String(req.url).split('?')[0]} ${res.statusCode} ${ms} ms`); salud.registrar({ metodo: req.method, url: req.url, estado: res.statusCode, ms, detalle: res.fzDetalle ?? null }); });
    const origin = req.headers.origin;
    res.aceptaCodificacion = String(req.headers['accept-encoding'] ?? '');
    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'OPTIONS') return send(res, 204, null, origin);
      const r = R.find(([m, re]) => m === req.method && re.test(url.pathname));
      if (!r) return send(res, 404, { error: 'Ruta no encontrada.' }, origin);
      const [, re, h, o] = r;
      let me = null;
      if (o.auth === 'opcional') {
        // Público, pero con sesión válida muestra más (ej. precios de la tienda).
        me = await currentUser(req).catch(() => null);
        if (me && (me.status !== 'activo' || me.debeCambiarClave)) me = null;
      } else if (o.auth) {
        me = await currentUser(req);
        if (!me) return send(res, 401, { error: 'Inicia sesión.' }, origin);
        if (me.status !== 'activo') return send(res, 403, { error: 'Tu cuenta no está activa.' }, origin);
        // Con contraseña temporal solo puede ver su sesión y cambiarla.
        if (me.debeCambiarClave && !['/api/auth/me', '/api/auth/cambiar-clave'].includes(url.pathname)) return send(res, 403, { error: 'Cambia tu contraseña temporal para continuar.', cambiarClave: true }, origin);
        // Correo sin verificar (si la administración lo activó): solo puede pedir el código, escribirlo o corregir su correo.
        else if (!['/api/auth/me', '/api/auth/verificar-correo', '/api/auth/verificar-correo/enviar', '/api/auth/mis-datos', '/api/auth/cambiar-clave'].includes(url.pathname) && await verifCorreo.requiere(me)) return send(res, 403, { error: 'Verifica tu correo para continuar.', verificarCorreo: true }, origin);
        // Un fallo al crear la ficha nunca bloquea al médico.
        else await asegurarFichaMedico(me).catch((e) => console.error('Ficha automática:', e.message));
      }
      const crudo = req.method === 'POST' && o.crudo ? await readRaw(req, o.limite ?? MAX_BODY) : null;
      const body = req.method === 'POST' && !o.crudo ? await readJson(req, o.limite ?? MAX_BODY) : {};
      const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket?.remoteAddress || null;
      const out = await h({ me, body, crudo, headers: req.headers, q: url.searchParams, p: url.pathname.match(re), ip, ua: String(req.headers['user-agent'] ?? '').slice(0, 300) });
      if (out && out.raw) return send(res, 200, null, origin, out.raw);
      const [status, payload] = Array.isArray(out) ? out : [200, out];
      return send(res, status, payload, origin);
    } catch (err) {
      if (err instanceof AuthError) return send(res, err.status, { error: err.message, fields: err.fields }, origin);
      if (err && /^(Fecha|Período|Tipo de período) inválid/.test(err.message)) return send(res, 422, { error: err.message }, origin);
      console.error(err);
      res.fzDetalle = detalleError(err); // la causa (sin datos personales) queda en Salud para la administración
      return send(res, 500, { error: 'Error interno. Intenta de nuevo.' }, origin);
    }
  };
  manejador.comercial = c; // para tareas programadas (limpieza mensual)
  manejador.recordatorios = recordatorios; // correos programados
  return manejador;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { DATABASE_URL, SESSION_SECRET, ALLOWED_ORIGINS = '', PORT = 8080, NODE_ENV, UPLOAD_DIR = './uploads' } = process.env;
  if (NODE_ENV === 'production' && !DATABASE_URL) { console.error('DATABASE_URL es obligatorio en producción.'); process.exit(1); }
  let store, data;
  if (DATABASE_URL) { store = await PostgresStore.connect(DATABASE_URL); data = new PgData(store.pool); }
  else { store = new MemoryStore(); data = new MemoryData(); console.warn('⚠ Sin DATABASE_URL: usando memoria (solo desarrollo, los datos se pierden).'); }
  const secret = SESSION_SECRET ?? (NODE_ENV === 'production' ? null : 'dev-only-secret-change-me-0123456789abcdef');
  if (!secret) { console.error('SESSION_SECRET es obligatorio.'); process.exit(1); }
  const app = createApp({ store, data, dominios: crearRevisorDominios(), files: crearArchivos(process.env, UPLOAD_DIR), mapas: crearMapas(), lugares: crearLugares(), correo: crearCorreo(), lectorIA: createLectorIA({ apiKey: process.env.IA_LECTURA === 'activa' ? process.env.ANTHROPIC_API_KEY : undefined, modelo: process.env.ANTHROPIC_MODELO || undefined }), lectorFecha: createLectorIA({ apiKey: process.env.IA_FECHA_VOUCHER === 'activa' ? process.env.ANTHROPIC_API_KEY : undefined, modelo: process.env.ANTHROPIC_MODELO_FECHA || 'claude-haiku-5-5' }), lectorReceta: createLectorIA({ apiKey: process.env.IA_FILTRO_RECETAS === 'activa' ? process.env.ANTHROPIC_API_KEY : undefined, modelo: process.env.ANTHROPIC_MODELO_RECETA || 'claude-haiku-5-5' }), sitio: process.env.SITIO_URL || 'https://fersuaz-web.pages.dev', sessionSecret: secret, allowedOrigins: ALLOWED_ORIGINS.split(',').filter(Boolean) });
  createServer(app).listen(PORT, () => console.log(`API FERSUAZ en :${PORT}`));
  // Tareas automáticas: con varios servidores, solo las corre el que tiene el candado (ver lider.js).
  const lider = crearLider(DATABASE_URL ? store.pool : null);
  const soloLider = (fn) => async () => { if (await lider()) return fn(); };
  // Vouchers rechazados que no se corrigieron en su mes: se eliminan al empezar el mes siguiente (al arrancar y cada 6 horas).
  if (DATABASE_URL) {
    const limpiar = soloLider(() => app.comercial.vouchers.limpiarRechazados()
      .then((r) => { if (r?.eliminados) console.log(`Vouchers rechazados eliminados: ${r.eliminados}`); }).catch((e) => console.error('Limpieza de vouchers:', e.message)));
    setTimeout(limpiar, 90_000).unref();
    // Correos programados: se revisa cada 10 minutos; cada tarea corre una vez al día (o el lunes) desde las 8:00 a. m.
    const correos = soloLider(() => app.recordatorios.revisar().then((r) => { if (r?.corrio?.length) console.log('Correos programados:', JSON.stringify(r.corrio)); }).catch((e) => console.error('Correos programados:', e.message)));
    setTimeout(correos, 120_000).unref(); setInterval(correos, 10 * 60_000).unref();
    setInterval(limpiar, 6 * 3600_000).unref();
  }
  // Revisión automática del aviso semanal del MICM: al arrancar y cada 6 horas (desactivar con MICM_AUTO=off).
  if (DATABASE_URL && process.env.MICM_AUTO !== 'off') {
    const revisar = soloLider(() => actualizarDesdeMicm({ data, audit: (e) => store.addAudit(e) })
      .then((r) => console.log(`MICM: ${r.estado}. ${r.mensaje ?? ''}`)).catch((e) => console.error('MICM:', e.message)));
    setTimeout(revisar, 60_000).unref();
    setInterval(revisar, 6 * 3600_000).unref();
  }
}
