import { createPagosExcluidos } from './pagos-excluidos.js';
// Aportes a médicos (anual, mensual y rango): configuración con versiones, participación de cada médico,
// cierre de meses (congela lo calculado), ciclos anuales y pagos únicos. Todo cálculo se hace aquí, en el servidor.
import { AuthError as HttpError } from './auth.js';
import { saludoMedico } from './recordatorios.js';
import { esFechaISO } from './periodos.js';
import { recetaAprobada } from './comercial.js';
import {
  TIPOS, MES, ISR_DEFECTO, mesSerial, sumarMeses, mesDeFecha, cicloDe, evaluarMesAnual, evaluarMesMensual, evaluarMesRango,
  liquidarCicloAnual, fechaPagoMes, fechaPagoHasta, retencion, estadoParticipacion, validarConfig, mapaPagos,
} from './aportes-calculo.js';
import { provinciaOficial, municipioOficial } from './territorio.js';
import { POR_CONFIRMAR } from './medicos.js';
import { avisoMes, avisoPago, sugerencias } from './aportes-avisos.js';
import { planImportacion, recortarFuente, claveMedico } from './aportes-importar.js';
import { createHash } from 'node:crypto';
import { mesesSinAporteMensual, DIAS_SIN_APORTE } from './vacaciones.js';
import { parecidosA } from './medicos-dup.js';

const GESTION = ['administrador', 'gerencia'];
const VER = ['administrador', 'gerencia', 'supervisor', 'finanzas'];
const PAGAR = ['administrador', 'gerencia', 'finanzas'];
const NOMBRE = { anual: 'Aporte anual', mensual: 'Aporte mensual', rango: 'Aporte rango' };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const MESES_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (m) => `${MESES_ES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

export function createAportes({ data, audit = async () => {}, hoy, notificar = null, notificarRoles = null, correoMedico = null, usuarios = null }) {
  const activo = (u) => u?.status === 'activo';
  const permitir = (ok, msg = 'No tienes permiso para los aportes a médicos.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (fields, msg = 'Revisa los datos marcados.') => { throw new HttpError(422, msg, fields); };
  const tipoValido = (t) => { if (!TIPOS.includes(t)) invalido({ tipo: 'Elige anual, mensual o rango.' }, 'Modalidad no válida.'); return t; };
  const mesHoy = () => hoy().slice(0, 7);

  // ------------------------------------------------------------ configuración (versiones, nunca se editan)
  async function configs(tipo) { return (await data.list('aporteConfigs', { tipo })).sort((a, b) => b.version - a.version); }
  async function vigente(tipo) { return (await configs(tipo))[0] ?? null; }
  async function verConfig(actor, tipo) {
    permitir(activo(actor) && VER.includes(actor.role));
    const xs = await configs(tipoValido(tipo));
    return { vigente: xs[0] ?? null, historial: xs };
  }
  async function guardarConfig(actor, tipo, input = {}) {
    permitir(activo(actor) && GESTION.includes(actor.role), 'Solo la administración o la gerencia configuran los aportes.');
    tipoValido(tipo);
    const { config, errores } = validarConfig(tipo, input);
    if (Object.keys(errores).length) invalido(errores);
    const antes = await vigente(tipo);
    const fila = await data.insert('aporteConfigs', { tipo, version: (antes?.version ?? 0) + 1, config, nota: String(input.nota ?? '').trim().slice(0, 300) || null, creadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'aporte_config_nueva_version', entity: 'aporte_config', entityId: fila.id, before: antes ? { version: antes.version, config: antes.config } : null, after: { tipo, version: fila.version, config } });
    return fila;
  }

  // ------------------------------------------------------------ participación de cada médico
  async function validarParticipacion(input, tipo, e) {
    const med = input.medicoId ? await data.get('medicos', String(input.medicoId)) : null;
    if (!med) e.medicoId = 'Elige el médico.';
    const fecha = (k) => {
      const v = input[k];
      if (v == null || v === '') return null;
      if (!esFechaISO(String(v))) { e[k] = 'Fecha no válida.'; return null; }
      return String(v);
    };
    const out = { fechaAceptacion: fecha('fechaAceptacion'), fechaInicio: fecha('fechaInicio'), fechaActivacion: fecha('fechaActivacion') };
    if (out.fechaInicio && !out.fechaAceptacion) e.fechaInicio = 'Primero pon la fecha de aceptación.';
    if (out.fechaInicio && out.fechaAceptacion && out.fechaInicio < out.fechaAceptacion) e.fechaInicio = 'El inicio no puede ser antes de la aceptación.';
    if (out.fechaActivacion && out.fechaInicio && out.fechaActivacion < out.fechaInicio) e.fechaActivacion = 'La activación no puede ser antes del inicio.';
    if (tipo === 'mensual') {
      const m = Number(input.montoMensual);
      if (!(m > 0 && m < 1e7)) e.montoMensual = 'Escribe el monto mensual en RD$.'; else out.montoMensual = r2(m);
    }
    // Día de pago de este médico (opcional). Vacío: la 4.ª semana del mes siguiente, como todos.
    if (tipo !== 'anual') {
      const d = input.diaPago == null || input.diaPago === '' ? null : Number(input.diaPago);
      if (d != null && !(Number.isInteger(d) && d >= 1 && d <= 28)) e.diaPago = 'Elige un día del 1 al 28, o déjalo vacío para la 4.ª semana.'; else out.diaPago = d;
    }
    if (tipo === 'anual' && input.metaMeses != null && input.metaMeses !== '') {
      const n = Number(input.metaMeses);
      if (!Number.isInteger(n) || n < 1 || n > 60) e.metaMeses = 'Entre 1 y 60 meses.'; else out.metaMeses = n;
    } else if (tipo === 'anual') out.metaMeses = null;
    if (tipo !== 'rango') {
      const cfg = await vigente(tipo);
      const cats = new Set((cfg?.config.categorias ?? []).map((c) => c.id));
      if (!cfg) e.medicamentos = `Primero configura el ${NOMBRE[tipo].toLowerCase()}.`;
      const lista = Array.isArray(input.medicamentos) ? input.medicamentos : [];
      const vistos = new Set(); out.medicamentos = [];
      for (const [i, m] of lista.entries()) {
        const x = m?.medicamentoId ? await data.get('medicamentos', String(m.medicamentoId)) : null;
        if (!x) { e[`medicamentos.${i}.medicamentoId`] = 'Elige un medicamento del catálogo.'; continue; }
        if (vistos.has(x.id)) { e[`medicamentos.${i}.medicamentoId`] = 'Ese medicamento ya está.'; continue; }
        if (cfg && !cats.has(m.categoria)) { e[`medicamentos.${i}.categoria`] = 'Elige una categoría configurada.'; continue; }
        const mm = m.mesesMinimos == null || m.mesesMinimos === '' ? null : Number(m.mesesMinimos);
        if (mm != null && (!Number.isInteger(mm) || mm < 1 || mm > 60)) { e[`medicamentos.${i}.mesesMinimos`] = 'Entre 1 y 60 meses.'; continue; }
        vistos.add(x.id);
        out.medicamentos.push({ medicamentoId: x.id, medicamento: x.nombre, categoria: m.categoria, ...(mm ? { mesesMinimos: mm } : {}) });
      }
    } else out.medicamentos = [];
    return { med, out };
  }
  async function guardarParticipacion(actor, input = {}) {
    permitir(activo(actor) && GESTION.includes(actor.role), 'Solo la administración o la gerencia asignan aportes.');
    const tipo = tipoValido(input.tipo);
    const e = {};
    const antes = input.id ? await data.get('aporteParticipaciones', String(input.id)) : null;
    if (input.id && !antes) throw new HttpError(404, 'Esa participación no existe.');
    if (antes && antes.tipo !== tipo) invalido({ tipo: 'La modalidad no se cambia: crea otra participación.' });
    const { med, out } = await validarParticipacion({ ...input, medicoId: antes?.medicoId ?? input.medicoId }, tipo, e);
    if (Object.keys(e).length) invalido(e);
    if (!antes && (await data.list('aporteParticipaciones', { medicoId: med.id, tipo })).length) throw new HttpError(409, `${med.nombre} ya tiene ${NOMBRE[tipo].toLowerCase()}. Edítalo.`);
    // Cambiar fechas o medicamentos no toca los meses ya cerrados: cada uno guardó lo que usó.
    const fila = antes
      ? await data.update('aporteParticipaciones', antes.id, { ...out, actualizadoPor: actor.id })
      : await data.insert('aporteParticipaciones', { medicoId: med.id, tipo, ...out, creadoPor: actor.id, actualizadoPor: actor.id });
    await audit({ actorId: actor.id, action: antes ? 'aporte_participacion_editada' : 'aporte_participacion_creada', entity: 'aporte_participacion', entityId: fila.id, before: antes, after: fila });
    return fila;
  }
  async function cambiarEstado(actor, id, { estado, motivo } = {}) {
    permitir(activo(actor) && GESTION.includes(actor.role), 'Solo la administración o la gerencia cambian el estado de un aporte.');
    const p = await data.get('aporteParticipaciones', String(id));
    if (!p) throw new HttpError(404, 'Esa participación no existe.');
    if (!['suspendido', 'cerrado', null].includes(estado ?? null)) invalido({ estado: 'Estado no válido.' });
    const m = String(motivo ?? '').trim();
    if (estado && m.length < 5) invalido({ motivo: 'Explica el motivo (mínimo 5 letras).' });
    const fila = await data.update('aporteParticipaciones', p.id, { estadoManual: estado ?? null, motivo: estado ? m : null, actualizadoPor: actor.id });
    await audit({ actorId: actor.id, action: estado ? `aporte_${estado}` : 'aporte_reanudado', entity: 'aporte_participacion', entityId: p.id, before: { estadoManual: p.estadoManual, motivo: p.motivo }, after: { estadoManual: fila.estadoManual, motivo: fila.motivo } });
    return fila;
  }

  /**
   * Cambiar a un médico de modalidad (por ejemplo, de mensual a anual). La de origen queda cerrada con el motivo y
   * conserva su historial: lo que ya estaba listo para pagar se puede pagar. La de destino empieza en `fechaInicio`,
   * con los medicamentos que existan en sus categorías. Si el médico ya estuvo en esa modalidad y estaba cerrada,
   * se reabre (su historial sigue); si está activa, no se cambia.
   */
  async function cambiarModalidad(actor, id, input = {}) {
    permitir(activo(actor) && GESTION.includes(actor.role), 'Solo la administración o la gerencia cambian la modalidad de un médico.');
    const p = await data.get('aporteParticipaciones', String(id));
    if (!p) throw new HttpError(404, 'Esa participación no existe.');
    const destino = tipoValido(input.tipo);
    if (destino === p.tipo) invalido({ tipo: 'Elige una modalidad distinta a la actual.' });
    const motivo = String(input.motivo ?? '').trim();
    const e = {};
    if (motivo.length < 5) e.motivo = 'Explica el motivo del cambio (mínimo 5 letras).';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.fechaInicio ?? ''))) e.fechaInicio = 'Elige desde cuándo empieza en la nueva modalidad.';
    const ultimo = (await data.list('aportePeriodos', { participacionId: p.id })).map((x) => x.mes).sort().at(-1);
    if (!e.fechaInicio && ultimo && String(input.fechaInicio).slice(0, 7) <= ultimo) e.fechaInicio = `Debe empezar después del último mes cerrado de la modalidad actual (${nombreMes(ultimo)}).`;
    if (Object.keys(e).length) invalido(e);
    const cfg = await vigente(destino);
    if (!cfg) throw new HttpError(409, `Primero configura el ${NOMBRE[destino].toLowerCase()}.`);
    const existente = (await data.list('aporteParticipaciones', { medicoId: p.medicoId, tipo: destino }))[0];
    let nueva;
    if (existente && existente.estadoManual !== 'cerrado') throw new HttpError(409, `El médico ya está activo en el ${NOMBRE[destino].toLowerCase()}.`);
    // Medicamentos: se pasan los que tengan su categoría en la modalidad de destino (el rango no usa categorías).
    const cats = new Set((cfg.config.categorias ?? []).map((c) => c.id));
    const meds = destino === 'rango' ? [] : (p.medicamentos ?? []).filter((m) => cats.has(m.categoria)).map(({ medicamentoId, categoria, mesesMinimos }) => ({ medicamentoId, categoria, ...(mesesMinimos ? { mesesMinimos } : {}) }));
    if (existente) {
      const ultimoDest = (await data.list('aportePeriodos', { participacionId: existente.id })).map((x) => x.mes).sort().at(-1);
      if (ultimoDest && String(input.fechaInicio).slice(0, 7) <= ultimoDest) invalido({ fechaInicio: `En esa modalidad ya hay meses cerrados hasta ${nombreMes(ultimoDest)}: elige una fecha posterior.` });
      // Los meses en que estuvo en otra modalidad quedan cerrados en cero ("no participaba"), para no evaluarlos dos veces.
      const desde = ultimoDest ? sumarMeses(ultimoDest, 1) : mesInicial(existente);
      for (let m = desde; m && m < String(input.fechaInicio).slice(0, 7); m = sumarMeses(m, 1)) {
        try { await data.insert('aportePeriodos', { participacionId: existente.id, tipo: destino, mes: m, configId: null, entrada: { fueraDeModalidad: true }, resultado: { fueraDeModalidad: true, meds: [], recetas: 0 }, generado: 0, pagable: 0, diferido: 0, logrado: false, ciclo: destino === 'anual' ? cicloDe(m, mesInicial(existente), existente.metaMeses ?? cfg.config.metaMeses ?? 12) || 1 : null, fuente: 'cierre', cerradoPor: actor.id }); }
        catch (err) { if (err?.code !== '23505') throw err; }
      }
      nueva = await data.update('aporteParticipaciones', existente.id, { estadoManual: null, motivo: `Volvió desde el ${NOMBRE[p.tipo].toLowerCase()}: ${motivo}`, actualizadoPor: actor.id,
        ...(destino === 'mensual' && input.montoMensual ? { montoMensual: Number(String(input.montoMensual).replace(/,/g, '')) } : {}) });
    } else {
      nueva = await guardarParticipacion(actor, { tipo: destino, medicoId: p.medicoId, fechaAceptacion: p.fechaAceptacion ?? input.fechaInicio, fechaInicio: input.fechaInicio,
        montoMensual: input.montoMensual, metaMeses: input.metaMeses, medicamentos: meds });
      nueva = await data.update('aporteParticipaciones', nueva.id, { motivo: `Cambió desde el ${NOMBRE[p.tipo].toLowerCase()}: ${motivo}` });
    }
    await data.update('aporteParticipaciones', p.id, { estadoManual: 'cerrado', motivo: `Cambió al ${NOMBRE[destino].toLowerCase()} desde el ${input.fechaInicio}: ${motivo}`, actualizadoPor: actor.id });
    // La solicitud del médico (si la había) queda atendida y su modalidad confirmada pasa a ser la nueva.
    await data.update('medicos', p.medicoId, { aporteConfirmado: destino, aporteCambioTipo: null, aporteCambioMotivo: null, aporteCambioAt: null });
    await audit({ actorId: actor.id, action: 'aporte_cambio_modalidad', entity: 'aporte_participacion', entityId: p.id, before: { tipo: p.tipo, participacionId: p.id }, after: { tipo: destino, participacionId: nueva.id, fechaInicio: input.fechaInicio, motivo } });
    try { const u = await usuarioDelMedico(p); if (u && notificar) await notificar(u, { saludo: await saludoDe(p), tipo: 'aporte', titulo: 'Cambio de modalidad de tu aporte', texto: `Desde el ${input.fechaInicio} participas en el ${NOMBRE[destino].toLowerCase()} (antes: ${NOMBRE[p.tipo].toLowerCase()}). Lo que ya ganaste en la modalidad anterior se conserva.`, enlace: `#miAporte?id=${nueva.id}` }); } catch (err) { console.error('Aviso de cambio:', err.message); }
    return { origen: p.id, item: nueva };
  }

  // ------------------------------------------------------------ actividad del médico (recetas aprobadas)
  async function recetasDe(medicoId, mes) {
    // Pago al médico: cuenta toda receta aprobada, tenga o no establecimiento (la regla del establecimiento es para las metas del representante).
    return (await data.list('recetas', { medicoId })).filter((r) => recetaAprobada(r) && String(r.fecha).startsWith(mes));
  }
  const actividadDe = (recetas) => {
    const a = {};
    for (const r of recetas) for (const l of r.items ?? []) a[l.medicamentoId] = r2((a[l.medicamentoId] ?? 0) + (Number(l.cajas ?? l.unidades) || 0));
    return a;
  };
  /** Primer mes que se evalúa: el de inicio (o el de aceptación si aún no hay inicio). */
  const mesInicial = (p) => mesDeFecha(p.fechaInicio);

  /** Calcula un mes con la configuración vigente y lo ya cerrado antes (no guarda nada). */
  async function calcularMes(p, mes, cfg, cerrados, ajustes = {}) {
    const previos = cerrados.filter((x) => x.mes < mes).sort((a, b) => a.mes.localeCompare(b.mes));
    if (p.tipo === 'rango') {
      const recetas = await recetasDe(p.medicoId, mes);
      const r = evaluarMesRango({ config: cfg.config, recetas });
      return { entrada: { recetaIds: r.recetaIds }, resultado: r, generado: r.generado, pagable: r.pagable, diferido: 0, logrado: r.logrado, ciclo: null };
    }
    const recetas = await recetasDe(p.medicoId, mes);
    const actividad = actividadDe(recetas);
    // Close Up del mes (29/12/2026): el % de prescripción de cada medicamento sale del reporte de Close Up del médico
    // (llenado desde el archivo). Lo que la gestión ajuste a mano en el cierre manda sobre Close Up.
    const [cu] = await data.list('closeupReportes', { medicoId: p.medicoId, mes });
    const deCloseUp = {}; for (const i of cu?.items ?? []) if (i.medicamentoId && Number.isFinite(Number(i.pct))) deCloseUp[i.medicamentoId] = Number(i.pct);
    ajustes = { ...deCloseUp, ...(ajustes ?? {}) };
    if (p.tipo === 'anual') {
      const meta = p.metaMeses ?? cfg.config.metaMeses ?? 12;
      const ciclo = cicloDe(mes, mesInicial(p), meta);
      const meses = {};
      for (const x of previos.filter((y) => y.ciclo === ciclo)) for (const m of x.resultado.meds ?? []) if (m.pct > 0) meses[m.medicamentoId] = (meses[m.medicamentoId] ?? 0) + 1;
      const r = evaluarMesAnual({ config: cfg.config, medicamentos: p.medicamentos, actividad, meses, ajustes });
      return { entrada: { actividad, recetaIds: recetas.map((x) => x.id), medicamentos: p.medicamentos, meta, ajustes }, resultado: r, generado: r.generado, pagable: 0, diferido: r.diferido, logrado: r.logrado, ciclo };
    }
    const meses = {};
    for (const x of previos) for (const m of x.resultado.meds ?? []) if (m.elegible) meses[m.medicamentoId] = (meses[m.medicamentoId] ?? 0) + 1;
    // Diferido sin liberar: lo diferido desde el último mes que pagó.
    let diferidoPrevio = 0;
    // Lo diferido antes del corte quedó saldado: no se libera después.
    for (const x of previos.filter((y) => !(p.corteMes && y.mes < p.corteMes))) { if (x.pagable > 0) diferidoPrevio = 0; diferidoPrevio += Number(x.diferido) || 0; }
    const r = evaluarMesMensual({ config: cfg.config, montoMensual: p.montoMensual, medicamentos: p.medicamentos, actividad, meses, ajustes, diferidoPrevio });
    return { entrada: { actividad, recetaIds: recetas.map((x) => x.id), medicamentos: p.medicamentos, montoMensual: p.montoMensual, ajustes }, resultado: r, generado: r.generado, pagable: r.pagable, diferido: r.diferido, logrado: r.logrado, ciclo: null };
  }

  const evaluable = (p) => !p.estadoManual && p.fechaAceptacion && p.fechaInicio;
  /** Meses que faltan por cerrar de una participación hasta `hasta` (inclusive), en orden. */
  function mesesPendientes(p, cerrados, hasta) {
    const ini = mesInicial(p); if (!ini || ini > hasta) return [];
    const hechos = new Set(cerrados.map((x) => x.mes)); const out = [];
    for (let s = mesSerial(ini); s <= mesSerial(hasta); s++) { const m = sumarMeses(ini, s - mesSerial(ini)); if (!hechos.has(m)) out.push(m); }
    return out;
  }

  /** Vista previa de un mes (lo que se cerraría), para todas las participaciones de la modalidad. */
  async function previsualizar(actor, tipo, mes, { ajustes = {} } = {}) {
    permitir(activo(actor) && VER.includes(actor.role));
    tipoValido(tipo);
    if (!MES.test(String(mes))) invalido({ mes: 'Elige el mes.' });
    const cfg = await vigente(tipo);
    if (!cfg) throw new HttpError(409, `Primero configura el ${NOMBRE[tipo].toLowerCase()}.`);
    const medicos = new Map((await data.list('medicos')).map((m) => [m.id, m]));
    const out = [];
    for (const p of await data.list('aporteParticipaciones', { tipo })) {
      if (!evaluable(p) || mesInicial(p) > mes) continue;
      const cerrados = await data.list('aportePeriodos', { participacionId: p.id });
      const ya = cerrados.find((x) => x.mes === mes);
      const calc = ya ?? await calcularMes(p, mes, cfg, cerrados, ajustes[p.id] ?? {});
      out.push({ participacionId: p.id, medico: medicos.get(p.medicoId)?.nombre ?? 'Médico', cerrado: Boolean(ya), pendientesAntes: mesesPendientes(p, cerrados, mes).filter((m) => m < mes).length, ...pick(calc) });
    }
    return { tipo, mes, config: { id: cfg.id, version: cfg.version }, items: out.sort((a, b) => a.medico.localeCompare(b.medico, 'es')), puedeCerrar: mes < mesHoy() };
  }
  const pick = (c) => ({ generado: c.generado, pagable: c.pagable, diferido: c.diferido, logrado: c.logrado, ciclo: c.ciclo, resultado: c.resultado });

  /**
   * Cierra un mes (y los anteriores que falten, en orden) para toda la modalidad. Solo meses ya terminados. Lo
   * cerrado se congela: guarda la versión de configuración, la actividad y los montos. Un mes cerrado no se repite.
   */
  async function cerrarMes(actor, tipo, mes, { ajustes = {}, mensaje = null } = {}) {
    permitir(activo(actor) && GESTION.includes(actor.role), 'Solo la administración o la gerencia cierran meses de aportes.');
    tipoValido(tipo);
    if (!MES.test(String(mes))) invalido({ mes: 'Elige el mes.' });
    if (mes >= mesHoy()) throw new HttpError(409, 'Solo se cierran meses ya terminados.');
    const cfg = await vigente(tipo);
    if (!cfg) throw new HttpError(409, `Primero configura el ${NOMBRE[tipo].toLowerCase()}.`);
    let cerradosAhora = 0; const participaciones = [];
    for (const p of await data.list('aporteParticipaciones', { tipo })) {
      if (!evaluable(p)) continue;
      const cerrados = await data.list('aportePeriodos', { participacionId: p.id });
      const faltan = mesesPendientes(p, cerrados, mes);
      if (!faltan.length) continue;
      let activacion = p.fechaActivacion;
      for (const m of faltan) {
        const calc = await calcularMes(p, m, cfg, cerrados, m === mes ? ajustes[p.id] ?? {} : {});
        let fila;
        try {
          fila = await data.insert('aportePeriodos', { participacionId: p.id, tipo, mes: m, configId: cfg.id, ...calc, fuente: 'cierre', cerradoPor: actor.id });
        } catch (err) { if (err?.code === '23505') continue; throw err; } // otro cierre simultáneo ya lo guardó
        cerrados.push(fila); cerradosAhora++;
        if (!activacion && calc.generado > 0) activacion = `${m}-01`;
      }
      if (activacion !== p.fechaActivacion) await data.update('aporteParticipaciones', p.id, { fechaActivacion: activacion });
      participaciones.push(p.id);
    }
    await audit({ actorId: actor.id, action: 'aporte_mes_cerrado', entity: 'aporte', entityId: `${tipo}:${mes}`, after: { tipo, mes, configVersion: cfg.version, meses: cerradosAhora, participaciones: participaciones.length } });
    const avisados = await avisarCierre(tipo, mes, participaciones, cfg, String(mensaje ?? '').trim().slice(0, 800) || null);
    return { tipo, mes, mesesCerrados: cerradosAhora, participaciones: participaciones.length, avisados };
  }

  // ------------------------------------------------------------ ciclos, por pagar y pagos
  /** Ciclos anuales con su liquidación. Lo pendiente de elegibilidad de un ciclo pasa al siguiente. */
  function ciclosAnuales(p, periodos, cfg) {
    const meta = p.metaMeses ?? cfg?.config.metaMeses ?? 12;
    const porCiclo = new Map();
    for (const x of periodos) { if (!porCiclo.has(x.ciclo)) porCiclo.set(x.ciclo, []); porCiclo.get(x.ciclo).push(x); }
    const ini = mesInicial(p);
    const ult = periodos.length ? Math.max(...periodos.map((x) => x.ciclo ?? 1)) : 1;
    let arrastre = {}; const out = [];
    for (let c = 1; c <= ult; c++) {
      const ps = (porCiclo.get(c) ?? []).sort((a, b) => a.mes.localeCompare(b.mes));
      const liq = liquidarCicloAnual({ periodos: ps.map((x) => ({ ...x.resultado, generado: x.generado, logrado: x.logrado })), meta, arrastre, categorias: cfg?.config.categorias ?? [] });
      const desde = ini ? sumarMeses(ini, (c - 1) * meta) : null;
      // Cada mes con sus medicamentos con apoyo (categoría y % de prescripción), también los que no generan monto:
      // así el médico ve que sí apoyó, pero que esa categoría no tiene aporte (o no llegó al % mínimo).
      const cats = new Map((cfg?.config.categorias ?? []).map((k) => [k.id, k]));
      const medsMes = (x) => (x.resultado?.meds ?? []).filter((m) => (Number(m.pct) || 0) > 0 || (Number(m.cajas) || 0) > 0).map((m) => {
        const k = cats.get(m.categoria);
        return { medicamentoId: m.medicamentoId, medicamento: m.medicamento ?? null, categoria: m.categoria ?? null, categoriaNombre: k?.etiqueta ?? null, pct: Number(m.pct) || 0, monto: Number(m.monto) || 0,
          motivo: Number(m.monto) > 0 ? null : !k || !(Number(k.monto) > 0) ? 'sin_monto' : (Number(m.pct) || 0) < (Number(k.pctMinimo) || 0) ? 'bajo_minimo' : 'sin_monto' };
      });
      out.push({ ciclo: c, desde, hasta: desde ? sumarMeses(desde, meta - 1) : null, meses: ps.map((x) => ({ mes: x.mes, logrado: x.logrado, generado: x.generado, fuera: Boolean(x.resultado?.fueraDeModalidad), meds: medsMes(x) })), ...liq, arrastreRecibido: arrastre, acuerdo: liq.completo ? (p.acuerdosCiclo?.[`ciclo-${c}`] ?? null) : null });
      if (liq.completo) arrastre = liq.pendienteElegibilidad;
    }
    // Si el último ciclo ya se completó, el siguiente está en curso (aunque aún no tenga meses cerrados),
    // con lo que pasó del anterior: así se ve dónde va el médico.
    if (out.length && out.at(-1).completo) {
      const c = out.at(-1).ciclo + 1; const desde = ini ? sumarMeses(ini, (c - 1) * meta) : null;
      out.push({ ciclo: c, desde, hasta: desde ? sumarMeses(desde, meta - 1) : null, meses: [], ...liquidarCicloAnual({ periodos: [], meta, arrastre, categorias: cfg?.config.categorias ?? [] }), arrastreRecibido: arrastre });
    }
    return out;
  }
  // Aporte mensual y vacaciones de más de 30 días: esos meses no se pagan (solo lo ve la administración).
  let cacheVac = null;
  async function sinAporte(medicoId) {
    if (!cacheVac || Date.now() - cacheVac.at > 2000) {
      const [vs, meds] = await Promise.all([data.list('vacaciones').catch(() => []), data.list('medicos')]);
      const deUsuario = new Map(); for (const v of vs) { const xs = deUsuario.get(v.usuarioId) ?? []; xs.push(v); deUsuario.set(v.usuarioId, xs); }
      cacheVac = { at: Date.now(), por: new Map(meds.filter((m) => m.usuarioId && deUsuario.has(m.usuarioId)).map((m) => [m.id, mesesSinAporteMensual(deUsuario.get(m.usuarioId))])) };
    }
    return cacheVac.por.get(medicoId) ?? new Map();
  }
  /** Meses del aporte mensual que no se pagan por vacaciones de más de 30 días (para la administración). */
  async function retenidosDe(p, periodos, pagos) {
    if (p.tipo !== 'mensual') return [];
    const fuera = await sinAporte(p.medicoId); if (!fuera.size) return [];
    const pagado = new Set(pagos.map((x) => x.clave));
    return periodos.filter((y) => y.pagable > 0 && !pagado.has(y.mes) && fuera.has(y.mes) && !(p.corteMes && y.mes < p.corteMes))
      .map((y) => { const v = fuera.get(y.mes); return { mes: y.mes, titulo: nombreMes(y.mes), monto: y.pagable, motivo: `Vacaciones de ${v.dias} días (del ${v.desde} al ${v.hasta}): más de ${DIAS_SIN_APORTE} días, este mes no se paga.` }; });
  }
  async function porPagarDe(p, periodos, pagos, cfgs) {
    const pagado = new Set(pagos.map((x) => x.clave));
    const out = [];
    if (p.tipo === 'anual') {
      const cfg = cfgs[0];
      for (const c of ciclosAnuales(p, periodos, cfg)) {
        const clave = `ciclo-${c.ciclo}`;
        // Monto acordado con el médico (si la gestión lo ajustó): reemplaza lo calculado para pagar este ciclo.
        const monto = c.acuerdo ? c.acuerdo.monto : c.pagable;
        if (!c.completo || monto <= 0 || pagado.has(clave)) continue;
        out.push({ clave, titulo: `Ciclo ${c.ciclo} (${nombreMes(c.desde)} a ${nombreMes(c.hasta)})${c.acuerdo ? ' · monto acordado' : ''}`, monto, calculado: c.pagable, acuerdo: c.acuerdo, meses: c.meses.map((m) => m.mes), desde: c.hasta, listo: true, isrPct: cfg?.config.isrPct ?? ISR_DEFECTO });
      }
      return out;
    }
    const porId = new Map(cfgs.map((c) => [c.id, c]));
    // Corte ("empezar desde cero"): lo de antes del mes de corte quedó saldado y no se paga.
    const fuera = p.tipo === 'mensual' ? await sinAporte(p.medicoId) : new Map();
    for (const x of periodos.filter((y) => y.pagable > 0 && !pagado.has(y.mes) && !fuera.has(y.mes) && !(p.corteMes && y.mes < p.corteMes))) {
      const cfg = porId.get(x.configId) ?? cfgs[0];
      const desde = fechaPagoMes(x.mes, p.diaPago); const hasta = fechaPagoHasta(x.mes, p.diaPago);
      out.push({ clave: x.mes, titulo: nombreMes(x.mes), monto: x.pagable, meses: [x.mes], desde, hasta, listo: hoy() >= desde, atrasado: hoy() > hasta, isrPct: cfg?.config.isrPct ?? ISR_DEFECTO });
    }
    return out;
  }
  async function resumen(p, cfgsPorTipo, medicos) {
    const periodos = (await data.list('aportePeriodos', { participacionId: p.id })).sort((a, b) => a.mes.localeCompare(b.mes));
    const pagos = (await data.list('aportePagos', { participacionId: p.id })).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const cfgs = cfgsPorTipo[p.tipo];
    const porPagar = await porPagarDe(p, periodos, pagos, cfgs);
    const retenidos = await retenidosDe(p, periodos, pagos);
    const ciclos = p.tipo === 'anual' ? ciclosAnuales(p, periodos, cfgs[0]) : null;
    // Anual: lo generado es por ciclo (una vez por medicamento), no la suma de los meses.
    const generado = p.tipo === 'anual' ? r2(ciclos.reduce((s, c) => s + c.generado - Object.values(c.arrastreRecibido ?? {}).reduce((t2, a) => t2 + a.monto, 0), 0)) : r2(periodos.reduce((s, x) => s + x.generado, 0));
    const pagado = r2(pagos.reduce((s, x) => s + x.monto, 0));
    const pendiente = p.tipo === 'anual'
      // En espera: lo del ciclo en curso (ya incluye lo que pasó del anterior), o lo que pasa al siguiente si está completo.
      ? r2(ciclos.at(-1)?.completo ? Object.values(ciclos.at(-1).pendienteElegibilidad ?? {}).reduce((s, x) => s + x.monto, 0) : ciclos.at(-1)?.generado ?? 0)
      : r2(periodos.filter((x) => !(p.corteMes && x.mes < p.corteMes)).reduce((d, x) => (x.pagable > 0 ? 0 : d) + (Number(x.diferido) || 0), 0));
    const estado = estadoParticipacion({ manual: p.estadoManual, fechaAceptacion: p.fechaAceptacion, fechaInicio: p.fechaInicio, fechaActivacion: p.fechaActivacion, hoy: hoy(), hayPorPagar: porPagar.some((x) => x.listo), hayPendiente: pendiente > 0, ultimoPago: pagos.at(-1)?.createdAt ?? null });
    const m = medicos.get(p.medicoId);
    const cicloActual = ciclos?.at(-1) ?? null;
    return { ...p, medico: m?.nombre ?? 'Médico', especialidad: m?.especialidad ?? null, medicoConCuenta: Boolean(m?.usuarioId), estado, solicitudCambio: solicitudDe(m), totales: { generado, pagado, pendiente, porPagar: r2(porPagar.reduce((s, x) => s + x.monto, 0)), mesesCerrados: periodos.length },
      proyeccionAnual: p.tipo === 'mensual' ? r2((p.montoMensual ?? 0) * 12) : null,
      cicloActual: cicloActual && { ciclo: cicloActual.ciclo, meta: cicloActual.meta, logrados: cicloActual.logrados, fallidos: cicloActual.fallidos, faltan: cicloActual.faltan, desde: cicloActual.desde, hasta: cicloActual.hasta, meses: cicloActual.meses },
      porPagar, retenidos, ultimoMes: periodos.at(-1)?.mes ?? null,
      // Mapa de pagos: lo pagado, lo por pagar y lo que viene (4.ª semana del mes siguiente o el día del médico).
      mapa: mapaPagos({ tipo: p.tipo, periodos, pagos, porPagar, hoy: hoy(), diaPago: p.diaPago ?? null, corteMes: p.corteMes ?? null, fechaInicio: p.fechaInicio ?? null,
        activa: !['suspendido', 'cerrado', 'pendiente_aceptacion', 'aceptado', 'pendiente_inicio'].includes(estado), cicloActual }).map((x) => (MES.test(x.titulo) ? { ...x, titulo: nombreMes(x.titulo) } : x)) };
  }
  async function cfgsTodas() { return Object.fromEntries(await Promise.all(TIPOS.map(async (t) => [t, await configs(t)]))); }
  async function listar(actor, { tipo } = {}) {
    permitir(activo(actor) && VER.includes(actor.role));
    if (tipo) tipoValido(tipo);
    const cfgs = await cfgsTodas(); const medicos = new Map((await data.list('medicos')).map((m) => [m.id, m]));
    const ps = await data.list('aporteParticipaciones', tipo ? { tipo } : {});
    const items = await Promise.all(ps.map((p) => resumen(p, cfgs, medicos)));
    return { items: items.sort((a, b) => a.medico.localeCompare(b.medico, 'es')), configurado: Object.fromEntries(TIPOS.map((t) => [t, Boolean(cfgs[t][0])])) };
  }
  async function detalle(actor, id) {
    const p = await data.get('aporteParticipaciones', String(id));
    if (!p) throw new HttpError(404, 'Esa participación no existe.');
    const medico = await data.get('medicos', p.medicoId);
    const propio = actor?.role === 'medico' && medico?.usuarioId === actor.id;
    permitir(activo(actor) && (VER.includes(actor.role) || propio));
    const cfgs = await cfgsTodas();
    const r = await resumen(p, cfgs, new Map([[medico.id, medico]]));
    const periodos = (await data.list('aportePeriodos', { participacionId: p.id })).sort((a, b) => a.mes.localeCompare(b.mes));
    const versiones = new Map(cfgs[p.tipo].map((c) => [c.id, c.version]));
    const pagos = await data.list('aportePagos', { participacionId: p.id });
    const ciclos = p.tipo === 'anual' ? ciclosAnuales(p, periodos, cfgs.anual[0]) : null;
    // Sugerencias del departamento comercial según el último mes cerrado.
    const ultimo = periodos.at(-1);
    const cfgUlt = cfgs[p.tipo].find((c) => c.id === ultimo?.configId) ?? cfgs[p.tipo][0];
    const sug = ultimo ? sugerencias({ tipo: p.tipo, periodo: ultimo, ciclo: ciclos?.find((c) => c.ciclo === ultimo.ciclo) ?? null, config: cfgUlt?.config ?? {}, nombres: await nombresMeds(p, periodos) }) : [];
    // Las demás modalidades del mismo médico, para cambiar de pestaña en su perfil.
    const todas = await data.list('aporteParticipaciones', { medicoId: p.medicoId });
    const visibles = [];
    for (const x of todas) if (!propio || x.id === p.id || x.estadoManual !== 'cerrado' || await conMovimientos(x)) visibles.push(x);
    const otras = visibles.map((x) => ({ id: x.id, tipo: x.tipo, cerrada: x.estadoManual === 'cerrado' })).sort((a, b) => TIPOS.indexOf(a.tipo) - TIPOS.indexOf(b.tipo));
    return { ...r, medicoCentro: medico.centro ?? null, medicoProvincia: medico.provincia ?? null, medicoMunicipio: medico.municipio ?? null, corte: p.corteMes ? { mes: p.corteMes, motivo: p.corteMotivo ?? null, fecha: p.corteAt ? String(p.corteAt).slice(0, 10) : null } : null, periodos: periodos.map((x) => ({ ...x, saldadoCorte: !!(p.corteMes && p.tipo !== 'anual' && x.mes < p.corteMes), configVersion: versiones.get(x.configId) ?? null })), pagos, ciclos, sugerencias: sug, otras };
  }
  /**
   * Paga lo que está listo. Recalcula en el servidor qué se puede pagar; el índice único impide pagar dos veces
   * el mismo mes o ciclo aunque dos personas lo intenten a la vez.
   */
  async function pagar(actor, id, { clave, referencia } = {}) {
    permitir(activo(actor) && PAGAR.includes(actor.role), 'Solo la administración, la gerencia o finanzas registran pagos de aportes.');
    const p = await data.get('aporteParticipaciones', String(id));
    if (!p) throw new HttpError(404, 'Esa participación no existe.');
    // Suspendido: no se paga. Cerrado (por ejemplo, cambió de modalidad): se paga lo que ya estaba listo.
    if (p.estadoManual === 'suspendido') throw new HttpError(409, 'El aporte está suspendido: no se paga.');
    await createPagosExcluidos({ data, audit: async () => {} }).exigirIncluido('medico', p.medicoId);
    const cfgs = await cfgsTodas();
    const periodos = await data.list('aportePeriodos', { participacionId: p.id });
    const pagos = await data.list('aportePagos', { participacionId: p.id });
    if (pagos.some((x) => x.clave === clave)) throw new HttpError(409, 'Ese período ya está pagado.');
    const item = (await porPagarDe(p, periodos, pagos, cfgs[p.tipo])).find((x) => x.clave === clave);
    if (!item) throw new HttpError(409, 'Ese período no tiene monto por pagar.');
    if (!item.listo) throw new HttpError(409, `Todavía no se puede pagar: desde el ${item.desde}.`);
    const { monto, isr, neto } = retencion(item.monto, item.isrPct);
    let fila;
    try {
      fila = await data.insert('aportePagos', { participacionId: p.id, tipo: p.tipo, clave, meses: item.meses, monto, isr, neto, detalle: { titulo: item.titulo, isrPct: item.isrPct ?? 0 }, pagadoPor: actor.id, referencia: String(referencia ?? '').trim().slice(0, 120) || null });
    } catch (err) { if (err?.code === '23505') throw new HttpError(409, 'Ese período ya está pagado.'); throw err; }
    await audit({ actorId: actor.id, action: 'aporte_pagado', entity: 'aporte_participacion', entityId: p.id, after: { clave, monto, isr, neto, meses: item.meses } });
    // Aviso del pago: campana y correo si el médico tiene cuenta; si no, correo al de su cuenta de banco.
    try {
      const a = avisoPago({ meses: item.meses ?? [], titulo: item.titulo });
      const u = await usuarioDelMedico(p);
      if (u && notificar) await notificar(u, { saludo: await saludoDe(p), tipo: 'aporte', titulo: a.titulo, texto: a.texto, enlace: '#miApoyo' });
      else if (correoMedico) { const m = await data.get('medicos', p.medicoId); if (m) await correoMedico(m, { titulo: a.titulo, texto: a.texto }); }
    } catch (e) { console.error('Aviso de pago:', e.message); }
    return fila;
  }
  /**
   * Monto acordado de un ciclo anual completo y sin pagar (acuerdo distinto con el médico). Solo la administración y la
   * gerencia. `monto: null` lo quita y vuelve al calculado. Queda en la auditoría con el calculado, el acordado y el motivo.
   */
  async function acordarCiclo(actor, id, ciclo, { monto, motivo } = {}) {
    permitir(activo(actor) && ['administrador', 'gerencia'].includes(actor.role), 'Solo la administración o la gerencia ajustan el monto de un ciclo.');
    const p = await data.get('aporteParticipaciones', String(id));
    if (!p) throw new HttpError(404, 'Esa participación no existe.');
    if (p.tipo !== 'anual') throw new HttpError(409, 'Solo el aporte anual tiene ciclos.');
    const n = Number(ciclo); const clave = `ciclo-${n}`;
    const cfgs = await cfgsTodas();
    const periodos = await data.list('aportePeriodos', { participacionId: p.id });
    const c = ciclosAnuales(p, periodos, cfgs.anual[0]).find((x) => x.ciclo === n);
    if (!c) throw new HttpError(404, 'Ese ciclo no existe.');
    if (!c.completo) throw new HttpError(409, 'El monto se ajusta cuando el ciclo está completo.');
    if ((await data.list('aportePagos', { participacionId: p.id })).some((x) => x.clave === clave)) throw new HttpError(409, 'Ese ciclo ya está pagado: lo pagado no se cambia.');
    const antes = p.acuerdosCiclo?.[clave] ?? null;
    const todos = { ...(p.acuerdosCiclo ?? {}) };
    if (monto == null || monto === '') delete todos[clave];
    else {
      const e = {}; const m = Number(monto);
      if (!Number.isFinite(m) || m < 0 || m > 10_000_000) e.monto = 'Escribe un monto entre RD$ 0 y RD$ 10,000,000.';
      if (String(motivo ?? '').trim().length < 10) e.motivo = 'Explica el acuerdo con el médico (al menos 10 letras).';
      if (Object.keys(e).length) throw new HttpError(422, 'Revisa el monto y el motivo.', e);
      todos[clave] = { monto: r2(m), calculado: c.pagable, motivo: String(motivo).trim().slice(0, 500), por: actor.id, en: new Date().toISOString() };
    }
    await data.update('aporteParticipaciones', p.id, { acuerdosCiclo: todos, actualizadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'aporte_ciclo_acordado', entity: 'aporte_participacion', entityId: p.id, before: { clave, acuerdo: antes }, after: { clave, acuerdo: todos[clave] ?? null, calculado: c.pagable } });
    return { clave, acuerdo: todos[clave] ?? null, calculado: c.pagable };
  }
  /** Solicitud de cambio de modalidad que hizo el médico desde su perfil (o null). */
  const solicitudDe = (m) => (m?.aporteCambioTipo ? { tipo: m.aporteCambioTipo, motivo: m.aporteCambioMotivo ?? null, fecha: m.aporteCambioAt ? String(m.aporteCambioAt).slice(0, 10) : null } : null);
  /**
   * Enlaza al médico con el aporte que eligió al registrarse (y que la gerencia confirmó al aprobar su cuenta):
   * crea su participación si no tiene ninguna abierta. El rango no necesita monto ni medicamentos, así que empieza
   * a evaluarse desde hoy; el anual y el mensual quedan "Aceptado" hasta que la gerencia ponga inicio, monto y
   * medicamentos. No reabre una participación cerrada ni crea dos (índice único médico + modalidad).
   */
  async function enlazarMedico(med, { actorId = null } = {}) {
    const tipo = med?.aporteConfirmado ?? (med?.usuarioId ? med?.aporteSolicitado : null);
    if (!med || !TIPOS.includes(tipo) || med.fusionadoCon) return null;
    const ps = await data.list('aporteParticipaciones', { medicoId: med.id });
    if (ps.some((p) => p.estadoManual !== 'cerrado' || p.tipo === tipo)) return null;
    // Si se parece a un médico que ya está en los aportes (por ejemplo, el del Excel), no se crea otro aporte:
    // queda en "Por asignar" para que la gerencia lo una con su ficha o lo asigne.
    const conAporte = new Set((await data.list('aporteParticipaciones')).map((p) => p.medicoId));
    if (parecidosA(med, await data.list('medicos')).some((m) => conAporte.has(m.id))) return null;
    const f = hoy();
    let fila;
    try {
      fila = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo, fechaAceptacion: f, fechaInicio: tipo === 'rango' ? f : null, medicamentos: [], motivo: 'Modalidad elegida por el médico al registrarse.', creadoPor: actorId, actualizadoPor: actorId });
    } catch (err) { if (err?.code === '23505') return null; throw err; }
    await audit({ actorId, action: 'aporte_participacion_enlazada', entity: 'aporte_participacion', entityId: fila.id, after: { medicoId: med.id, tipo, fechaAceptacion: f, fechaInicio: fila.fechaInicio ?? null } });
    return fila;
  }
  /**
   * Médicos que se registraron en el portal y todavía no están en ningún aporte abierto, con las fichas que
   * podrían ser la misma persona (para unirlas en vez de duplicar).
   */
  async function porAsignar(actor) {
    permitir(activo(actor) && VER.includes(actor.role));
    const medicos = await data.list('medicos');
    const parts = await data.list('aporteParticipaciones');
    const abiertas = new Map();
    for (const p of parts) if (p.estadoManual !== 'cerrado') { if (!abiertas.has(p.medicoId)) abiertas.set(p.medicoId, []); abiertas.get(p.medicoId).push(p.tipo); }
    const lugar = (m) => [m.municipio, m.provincia].filter((x) => x && x !== POR_CONFIRMAR).join(', ') || null;
    const pendiente = (m) => m.usuarioId && m.estado !== 'inactivo' && !m.fusionadoCon && !abiertas.has(m.id);
    const quitados = medicos.filter((m) => pendiente(m) && m.porAsignarQuitado).map((m) => ({ id: m.id, nombre: m.nombre, motivo: m.porAsignarQuitado.motivo ?? null, fecha: m.porAsignarQuitado.fecha ?? null }));
    const items = medicos.filter((m) => pendiente(m) && !m.porAsignarQuitado).map((m) => ({
      id: m.id, nombre: m.nombre, especialidad: m.especialidad && m.especialidad !== POR_CONFIRMAR ? m.especialidad : null, lugar: lugar(m),
      lugares: (m.lugares ?? []).map((l) => l.nombre).filter(Boolean), cuentaPorAprobar: m.estado === 'pendiente',
      elegido: m.aporteConfirmado ?? m.aporteSolicitado ?? null, solicitud: solicitudDe(m), registrado: m.createdAt ?? null,
      parecidos: parecidosA(m, medicos).map((x) => ({ id: x.id, nombre: x.nombre, especialidad: x.especialidad && x.especialidad !== POR_CONFIRMAR ? x.especialidad : null, lugar: lugar(x), aportes: abiertas.get(x.id) ?? [], conCuenta: Boolean(x.usuarioId) })),
    }));
    // Cuentas de médico sin ficha activa: también salen, para que ningún médico registrado se quede fuera de los aportes.
    const conFicha = new Set(medicos.filter((m) => m.usuarioId && m.estado !== 'inactivo' && !m.fusionadoCon).map((m) => m.usuarioId));
    const sinFicha = usuarios ? (await usuarios.listUsers()).filter((u) => u.role === 'medico' && !['rechazado', 'inactivo'].includes(u.status) && !conFicha.has(u.id))
      .map((u) => ({ id: `cuenta-${u.id}`, usuarioId: u.id, sinFicha: true, nombre: u.fullName, especialidad: null, lugar: null, lugares: [], cuentaPorAprobar: u.status === 'pendiente', elegido: null, solicitud: null, registrado: u.createdAt ?? null, parecidos: parecidosA({ id: null, nombre: u.fullName }, medicos).map((x) => ({ id: x.id, nombre: x.nombre, especialidad: x.especialidad && x.especialidad !== POR_CONFIRMAR ? x.especialidad : null, lugar: lugar(x), aportes: abiertas.get(x.id) ?? [], conCuenta: Boolean(x.usuarioId) })) })) : [];
    const todos = [...items, ...sinFicha];
    return { items: todos.sort((a, b) => String(b.registrado ?? '').localeCompare(String(a.registrado ?? '')) || a.nombre.localeCompare(b.nombre, 'es')), quitados };
  }
  const GESTIONAN = ['administrador', 'gerencia'];
  async function registradoPorAsignar(actor, id) {
    permitir(activo(actor) && GESTIONAN.includes(actor.role), 'Solo la administración o la gerencia ordenan los médicos por asignar.');
    const m = await data.get('medicos', String(id));
    if (!m || m.estado === 'inactivo' || m.fusionadoCon || !m.usuarioId) throw new HttpError(404, 'Ese médico ya no está por asignar.');
    return m;
  }
  /** "No es el mismo": la ficha sugerida no es esta persona. Si ya no queda ninguna parecida con aporte, entra a la modalidad que eligió. */
  async function noEsElMismo(actor, id, otroId) {
    const m = await registradoPorAsignar(actor, id);
    const otro = await data.get('medicos', String(otroId ?? ''));
    if (!otro) invalido({ otroId: 'Esa ficha no existe.' });
    const lista = [...new Set([...(m.noEsMismo ?? []), otro.id])];
    const nuevo = await data.update('medicos', m.id, { noEsMismo: lista });
    await audit({ actorId: actor.id, action: 'medico_no_es_mismo', entity: 'medico', entityId: m.id, after: { otroId: otro.id, otro: otro.nombre } });
    const part = await enlazarMedico(nuevo, { actorId: actor.id });
    return { enlazado: part ? { id: part.id, tipo: part.tipo } : null };
  }
  /** Quitar de "Por asignar" (por ejemplo, un registro de prueba). No borra la cuenta ni la ficha; se puede devolver. */
  /** La gestión pone (o corrige) el tipo de aporte de un médico registrado que no lo eligió. */
  async function elegirAportePorAsignar(actor, id, tipo) {
    const m = await registradoPorAsignar(actor, id);
    const t = String(tipo ?? '').trim().toLowerCase();
    if (!['anual', 'mensual', 'rango'].includes(t)) invalido({ tipo: 'Elige el tipo de aporte: anual, mensual o por rango.' });
    await data.update('medicos', m.id, { aporteSolicitado: t });
    await audit({ actorId: actor.id, action: 'medico_aporte_elegido_por_gestion', entity: 'medico', entityId: m.id, before: { aporteSolicitado: m.aporteSolicitado ?? null }, after: { aporteSolicitado: t } });
    return { ok: true, tipo: t };
  }
  async function quitarDePorAsignar(actor, id, motivo) {
    const m = await registradoPorAsignar(actor, id);
    const mot = String(motivo ?? '').trim().slice(0, 300);
    if (mot.length < 3) invalido({ motivo: 'Escribe por qué se quita.' });
    await data.update('medicos', m.id, { porAsignarQuitado: { motivo: mot, fecha: hoy(), por: actor.id } });
    await audit({ actorId: actor.id, action: 'medico_quitado_por_asignar', entity: 'medico', entityId: m.id, after: { motivo: mot } });
    return { ok: true };
  }
  async function devolverAPorAsignar(actor, id) {
    const m = await registradoPorAsignar(actor, id);
    await data.update('medicos', m.id, { porAsignarQuitado: null });
    await audit({ actorId: actor.id, action: 'medico_devuelto_por_asignar', entity: 'medico', entityId: m.id, before: m.porAsignarQuitado ?? null });
    return { ok: true };
  }
  /** Una cuenta de médico sin ficha: se le crea su ficha (con su nombre) para poder unirla o asignarle aporte. */
  async function crearFichaDeCuenta(actor, userId) {
    permitir(activo(actor) && GESTIONAN.includes(actor.role), 'Solo la administración o la gerencia crean fichas.');
    const u = usuarios ? await usuarios.findUserById(String(userId)) : null;
    if (!u || u.role !== 'medico') throw new HttpError(404, 'Esa cuenta de médico no existe.');
    const ya = (await data.list('medicos')).find((m) => m.usuarioId === u.id && m.estado !== 'inactivo' && !m.fusionadoCon);
    if (ya) return { id: ya.id, ya: true };
    const m = await data.insert('medicos', { nombre: u.fullName, usuarioId: u.id, especialidad: POR_CONFIRMAR, provincia: POR_CONFIRMAR, municipio: POR_CONFIRMAR, estado: u.status === 'activo' ? 'validado' : 'pendiente', fuente: 'registro', creadoPor: actor.id, lugares: [] });
    await audit({ actorId: actor.id, action: 'medico_ficha_de_cuenta', entity: 'medico', entityId: m.id, after: { usuarioId: u.id } });
    return { id: m.id };
  }
  /** El médico pide cambiar su modalidad. Solo queda la solicitud: la gerencia decide y hace el cambio. */
  async function solicitarCambio(actor, { tipo, motivo } = {}) {
    permitir(activo(actor) && actor.role === 'medico', 'Solo el médico solicita el cambio de su aporte.');
    const med = (await data.list('medicos')).find((m) => m.usuarioId === actor.id);
    if (!med) throw new HttpError(404, 'No encontramos tu ficha de médico.');
    const t = String(tipo ?? '').toLowerCase();
    if (!TIPOS.includes(t)) invalido({ tipo: 'Elige anual, mensual o por rango.' });
    const abiertas = (await data.list('aporteParticipaciones', { medicoId: med.id })).filter((p) => p.estadoManual !== 'cerrado');
    const actual = abiertas[0]?.tipo ?? med.aporteConfirmado ?? med.aporteSolicitado ?? null;
    if (t === actual) invalido({ tipo: 'Ese ya es tu tipo de aporte.' });
    const m = String(motivo ?? '').trim().slice(0, 500);
    const out = await data.update('medicos', med.id, { aporteCambioTipo: t, aporteCambioMotivo: m || null, aporteCambioAt: new Date().toISOString() });
    await audit({ actorId: actor.id, action: 'aporte_cambio_solicitado', entity: 'medico', entityId: med.id, before: { tipo: actual }, after: { tipo: t, motivo: m || null } });
    const enlace = abiertas[0] ? `#aporte?id=${abiertas[0].id}` : `#aportes?tipo=${t}&agregar=${med.id}`;
    try { await notificarRoles?.(['administrador', 'gerencia'], { tipo: 'aporte', titulo: 'Un médico pide cambiar su aporte', texto: `${med.nombre} pide pasar ${actual ? `del ${NOMBRE[actual].toLowerCase()} ` : ''}al ${NOMBRE[t].toLowerCase()}${m ? `. Motivo: ${m}` : ''}.`, enlace }); } catch (e) { console.error('Aviso de cambio de aporte:', e.message); }
    return { solicitud: solicitudDe(out) };
  }
  /** El médico retira su solicitud de cambio. */
  async function retirarSolicitud(actor) {
    permitir(activo(actor) && actor.role === 'medico', 'Solo para médicos.');
    const med = (await data.list('medicos')).find((m) => m.usuarioId === actor.id);
    if (!med?.aporteCambioTipo) return { solicitud: null };
    await data.update('medicos', med.id, { aporteCambioTipo: null, aporteCambioMotivo: null, aporteCambioAt: null });
    await audit({ actorId: actor.id, action: 'aporte_cambio_retirado', entity: 'medico', entityId: med.id, before: solicitudDe(med) });
    return { solicitud: null };
  }
  const conMovimientos = async (p) => (await data.list('aportePeriodos', { participacionId: p.id })).some((x) => !x.resultado?.fueraDeModalidad) || (await data.list('aportePagos', { participacionId: p.id })).length > 0;
  /** El médico ve sus propios aportes (solo lectura). Si aún no está enlazado con el que eligió, se enlaza aquí. */
  async function mios(actor) {
    permitir(activo(actor) && actor.role === 'medico', 'Solo para médicos.');
    const med = (await data.list('medicos')).find((m) => m.usuarioId === actor.id);
    if (!med) return { items: [] };
    await enlazarMedico(med);
    const cfgs = await cfgsTodas();
    // Al médico no se le muestra un aporte cerrado que nunca tuvo meses ni pagos (confunde); queda en el historial de la gestión.
    const ps = [];
    for (const p of await data.list('aporteParticipaciones', { medicoId: med.id })) if (p.estadoManual !== 'cerrado' || await conMovimientos(p)) ps.push(p);
    // Al médico no se le muestra lo retenido por vacaciones (solo la administración lo ve).
    return { items: (await Promise.all(ps.map((p) => resumen(p, cfgs, new Map([[med.id, med]]))))).map(({ retenidos, ...x }) => x), elegido: med.aporteConfirmado ?? med.aporteSolicitado ?? null, solicitud: solicitudDe(med) };
  }

  // ------------------------------------------------------------ avisos al médico (campana y correo)
  /** Usuario del médico de una participación (solo si tiene cuenta en el portal). */
  /** Saludo de los correos al médico: "Dra. Ana Pérez". */
  async function saludoDe(p) { const m = await data.get('medicos', p.medicoId); return m ? saludoMedico(m) : null; }
  async function usuarioDelMedico(p) { const m = await data.get('medicos', p.medicoId); return m?.usuarioId ?? null; }
  async function nombresMeds(p, periodos) {
    const ns = new Map((p.medicamentos ?? []).map((m) => [m.medicamentoId, m.medicamento]));
    for (const x of periodos) for (const m of x.resultado?.meds ?? []) if (m.medicamento && !ns.has(m.medicamentoId)) ns.set(m.medicamentoId, m.medicamento);
    for (const m of await data.list('medicamentos')) if (!ns.has(m.id)) ns.set(m.id, m.nombre);
    return ns;
  }
  /** Tras cerrar un mes: a cada médico con cuenta, su resultado del mes y sugerencias. Nunca bloquea el cierre. */
  async function avisarCierre(tipo, mes, ids, cfg, mensaje) {
    if (!notificar) return 0;
    let n = 0;
    for (const id of ids) {
      try {
        const p = await data.get('aporteParticipaciones', id); const usuario = p && (await usuarioDelMedico(p)); if (!usuario) continue;
        const periodos = (await data.list('aportePeriodos', { participacionId: p.id })).sort((a, b) => a.mes.localeCompare(b.mes));
        const periodo = periodos.find((x) => x.mes === mes); if (!periodo) continue;
        const ciclo = tipo === 'anual' ? ciclosAnuales(p, periodos, cfg).find((c) => c.ciclo === periodo.ciclo) ?? null : null;
        const a = avisoMes({ tipo, periodo, ciclo, config: cfg.config, nombres: await nombresMeds(p, periodos), mensaje });
        await notificar(usuario, { saludo: await saludoDe(p), tipo: 'aporte', titulo: a.titulo, texto: a.texto, enlace: '#miApoyo' });
        n++;
      } catch (e) { console.error('Aviso de aporte:', e.message); }
    }
    return n;
  }
  /** Mensaje o sugerencia del departamento comercial a un médico (campana y correo). */
  async function enviarMensaje(actor, id, { texto } = {}) {
    permitir(activo(actor) && GESTION.includes(actor.role), 'Solo la administración o la gerencia envían mensajes a los médicos.');
    const p = await data.get('aporteParticipaciones', String(id));
    if (!p) throw new HttpError(404, 'Esa participación no existe.');
    const t = String(texto ?? '').trim();
    if (t.length < 5) invalido({ texto: 'Escribe el mensaje (al menos 5 caracteres).' });
    const usuario = await usuarioDelMedico(p);
    if (!usuario) throw new HttpError(409, 'Este médico no tiene cuenta en el portal todavía: no se le puede avisar.');
    await notificar?.(usuario, { tipo: 'aporte', titulo: 'Mensaje del departamento comercial', texto: t.slice(0, 1500), enlace: '#miApoyo' });
    await audit({ actorId: actor.id, action: 'aporte_mensaje_medico', entity: 'aporte_participacion', entityId: p.id, after: { texto: t.slice(0, 1500) } });
    return { enviado: true };
  }

  // ------------------------------------------------------------ importar el historial del portal anterior
  let importando = false;
  /**
   * body: { fuente: { doctorProfiles, maPayments }, aplicar: bool, sinPago: 'pagado' | 'pendiente' }.
   * Sin aplicar devuelve la vista previa. Al aplicar, lo que ya existe no se duplica ni se cambia:
   * meses y pagos tienen índice único y los médicos y participaciones existentes se reutilizan.
   */
  async function importarHistorial(actor, body = {}) {
    try { return await importarHistorialSeguro(actor, body); } catch (e) {
      if (e instanceof HttpError) throw e;
      // Error inesperado con un archivo real: se muestra la causa técnica (sin datos del archivo) para poder corregirla.
      console.error('importarHistorial', e);
      const donde = String(e.stack ?? '').split('\n').slice(1, 3).map((l) => l.replace(/.*\/src\//, '').replace(/\)$/, '').trim()).join(' < ');
      throw new HttpError(500, `No se pudo procesar el archivo. Envíale este detalle a soporte: ${e.name}: ${String(e.message).slice(0, 160)} (${donde})`);
    }
  }
  async function importarHistorialSeguro(actor, body = {}) {
    permitir(activo(actor) && actor.role === 'administrador', 'Solo la administración importa el historial del portal anterior.');
    const fuente = recortarFuente(body.fuente ?? {});
    if (!fuente.doctorProfiles.length && !(fuente.base.economicos.length + fuente.base.tabla.length)) invalido({ fuente: 'El archivo no tiene perfiles de médicos (doctorProfiles).' }, 'Ese archivo no parece la copia del portal anterior.');
    const [medicos, medicamentos] = await Promise.all([data.list('medicos'), data.list('medicamentos')]);
    const mapeo = body.mapeo && typeof body.mapeo === 'object' ? Object.fromEntries(Object.entries(body.mapeo).filter(([, v]) => v === '' || medicamentos.some((m) => String(m.id) === String(v)))) : {};
    const plan = planImportacion({ fuente, medicos: medicos.filter((m) => m.estado !== 'rechazado'), medicamentos, hastaMes: mesHoy(), mapeo });
    const anualVigente = await vigente('anual');
    const huella = createHash('sha256').update(JSON.stringify(fuente)).digest('hex');
    // Pagables históricos sin pago registrado en el portal anterior (meses o ciclos completos).
    const pagadosViejos = new Set(plan.pagos.map((x) => `${x.clave}|${x.tipo}|${x.mes}`));
    let sinPagoMonto = 0; let sinPagoCant = 0; let anualGenerado = 0;
    const metaGeneral = anualVigente?.config.metaMeses ?? plan.configAnual?.metaMeses ?? 12;
    // Categorías con su id (C1, C2…) para el promedio del ciclo: las vigentes o las que se proponen del portal anterior.
    const catsAnual = anualVigente?.config.categorias ?? (plan.configAnual ? validarConfig('anual', plan.configAnual).config?.categorias : null) ?? [];
    for (const it of plan.items) for (const a of it.aportes) {
      if (a.tipo !== 'anual') {
        for (const per of a.periodos) if (per.pagable > 0 && !pagadosViejos.has(`${it.clave}|${a.tipo}|${per.mes}`)) { sinPagoMonto += per.pagable; sinPagoCant++; }
        continue;
      }
      // Anual: ciclos completos dentro del historial, como los liquidará el portal nuevo.
      const meta = a.metaMeses ?? metaGeneral; const ini = mesDeFecha(a.fechaInicio) ?? a.periodos[0]?.mes; if (!ini) continue;
      const porCiclo = new Map();
      for (const per of a.periodos) { const c = cicloDe(per.mes, ini, meta) || 1; porCiclo.set(c, [...(porCiclo.get(c) ?? []), per]); }
      let arrastre = {};
      for (const c of [...porCiclo.keys()].sort((x, y) => x - y)) {
        const liq = liquidarCicloAnual({ periodos: porCiclo.get(c).map((x) => ({ ...x.resultado, generado: x.generado, logrado: x.logrado })), meta, arrastre, categorias: catsAnual });
        anualGenerado += liq.generado - Object.values(arrastre).reduce((t2, x) => t2 + x.monto, 0);
        if (!liq.completo) break;
        arrastre = liq.pendienteElegibilidad;
        const pagadoViejo = plan.pagos.some((x) => x.clave === it.clave && x.tipo === 'anual' && porCiclo.get(c).some((y) => y.mes === x.mes));
        if (liq.pagable > 0 && !pagadoViejo) { sinPagoMonto += liq.pagable; sinPagoCant++; }
      }
    }
    const configPropuesta = !anualVigente && plan.configAnual ? validarConfig('anual', plan.configAnual) : null;
    const rangoVigente = await vigente('rango');
    const rangoPropuesta = !rangoVigente && plan.configRango ? validarConfig('rango', plan.configRango) : null;
    // Anual: una vez por medicamento en cada ciclo (no la suma de los meses).
    const otrosGenerado = plan.items.flatMap((x) => x.aportes).filter((a) => a.tipo !== 'anual').reduce((t2, a) => t2 + a.periodos.reduce((u, per) => u + per.generado, 0), 0);
    const vista = { huella, resumen: { ...plan.resumen, generado: r2(otrosGenerado + anualGenerado) }, avisos: plan.avisos, unidos: plan.unidos, medicamentosSinEmparejar: plan.medicamentosSinEmparejar, emparejados: plan.emparejados,
      configAnual: configPropuesta && !Object.keys(configPropuesta.errores).length ? configPropuesta.config : null, hayConfigAnual: Boolean(anualVigente),
      configRango: rangoPropuesta && !Object.keys(rangoPropuesta.errores).length ? rangoPropuesta.config : null, hayConfigRango: Boolean(rangoVigente),
      nuevos: plan.items.filter((x) => x.nuevo).map((x) => x.nombre), sinPago: { cantidad: sinPagoCant, monto: r2(sinPagoMonto) } };
    if (!body.aplicar) return vista;
    if (!['pagado', 'pendiente'].includes(body.sinPago)) invalido({ sinPago: 'Elige qué hacer con lo pagable del historial que no tiene pago registrado.' });
    if (importando) throw new HttpError(409, 'Ya hay una importación en curso. Espera a que termine.');
    importando = true;
    const cont = { medicosCreados: 0, participacionesCreadas: 0, meses: 0, mesesYaEstaban: 0, pagos: 0, pagosYaEstaban: 0, marcadosPagados: 0 };
    try {
      // Configuración anual del portal anterior como versión 1, solo si aquí no hay ninguna y la administración lo pidió.
      if (body.usarConfigAnual && vista.configAnual && !(await vigente('anual'))) {
        const fila = await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: vista.configAnual, nota: 'Importada del portal anterior', creadoPor: actor.id });
        await audit({ actorId: actor.id, action: 'aporte_config_nueva_version', entity: 'aporte_config', entityId: fila.id, before: null, after: { tipo: 'anual', version: 1, config: vista.configAnual, fuente: 'portal-anterior' } });
        cont.configAnual = true;
      }
      if (body.usarConfigRango && vista.configRango && !(await vigente('rango'))) {
        const fila = await data.insert('aporteConfigs', { tipo: 'rango', version: 1, config: vista.configRango, nota: 'Importada del portal anterior (tabla de rangos)', creadoPor: actor.id });
        await audit({ actorId: actor.id, action: 'aporte_config_nueva_version', entity: 'aporte_config', entityId: fila.id, before: null, after: { tipo: 'rango', version: 1, config: vista.configRango, fuente: 'portal-anterior' } });
        cont.configRango = true;
      }
      const cfgs = await cfgsTodas();
      const insertar = async (col, fila, clave) => { try { await data.insert(col, fila); cont[clave]++; return true; } catch (e) { if (e.code === '23505' || /duplicad|unique/i.test(e.message)) { cont[`${clave}YaEstaban`] = (cont[`${clave}YaEstaban`] ?? 0) + 1; return false; } throw e; } };
      for (const it of plan.items) {
        let medicoId = it.medicoId;
        if (!medicoId) {
          const ya = (await data.list('medicos')).find((m) => claveMedico(m.nombre) === it.clave);
          const provincia = provinciaOficial(it.zona) ?? POR_CONFIRMAR;
          medicoId = ya?.id ?? (await data.insert('medicos', { nombre: it.nombre, especialidad: it.especialidad ?? POR_CONFIRMAR, centro: it.centro, provincia, municipio: (provincia !== POR_CONFIRMAR && municipioOficial(provincia, it.zona)) || POR_CONFIRMAR, estado: 'validado', fuente: 'portal-anterior', creadoPor: actor.id })).id;
          if (!ya) cont.medicosCreados++;
        }
        for (const a of it.aportes) {
          let p = (await data.list('aporteParticipaciones', { medicoId, tipo: a.tipo }))[0];
          if (!p) {
            p = await data.insert('aporteParticipaciones', { medicoId, tipo: a.tipo, fechaAceptacion: a.fechaAceptacion, fechaInicio: a.fechaInicio, fechaActivacion: a.fechaActivacion, montoMensual: a.montoMensual, metaMeses: a.metaMeses, medicamentos: a.medicamentos, motivo: 'Importado del portal anterior', creadoPor: actor.id, actualizadoPor: actor.id });
            cont.participacionesCreadas++;
          }
          const meta = p.metaMeses ?? cfgs.anual[0]?.config.metaMeses ?? 12;
          const yaCerrados = new Set((await data.list('aportePeriodos', { participacionId: p.id })).map((x) => x.mes));
          for (const per of a.periodos) {
            if (yaCerrados.has(per.mes)) { cont.mesesYaEstaban++; continue; }
            if (mesInicial(p) && per.mes < mesInicial(p)) { cont.mesesAntesDeInicio = (cont.mesesAntesDeInicio ?? 0) + 1; continue; } // la participación que ya existía empieza después
            await insertar('aportePeriodos', { participacionId: p.id, tipo: a.tipo, mes: per.mes, configId: null, entrada: { fuente: 'portal-anterior', tipoOriginal: a.tipoOriginal, huella }, resultado: per.resultado,
              generado: per.generado, pagable: per.pagable, diferido: per.diferido, logrado: per.logrado, ciclo: a.tipo === 'anual' ? (cicloDe(per.mes, mesInicial(p) ?? a.periodos[0].mes, meta) || 1) : null, fuente: 'historico', cerradoPor: actor.id }, 'meses');
          }
          // Pagos del portal anterior de esta modalidad
          const periodos = await data.list('aportePeriodos', { participacionId: p.id });
          const ciclos = a.tipo === 'anual' ? ciclosAnuales(p, periodos, cfgs.anual[0]) : [];
          const existentes = await data.list('aportePagos', { participacionId: p.id });
          const usadas = new Set(existentes.map((x) => x.clave));
          const importados = new Set(existentes.map((x) => x.detalle?.idOriginal).filter(Boolean));
          for (const x of plan.pagos.filter((y) => y.clave === it.clave && y.tipo === a.tipo)) {
            if (importados.has(x.idOriginal)) { cont.pagosYaEstaban++; continue; }
            let clave = `historico-${x.idOriginal}`;
            if (a.tipo === 'anual') { const c = x.mes && ciclos.find((y) => y.completo && y.meses.some((m) => m.mes === x.mes)); if (c && !usadas.has(`ciclo-${c.ciclo}`)) clave = `ciclo-${c.ciclo}`; }
            else if (x.mes && periodos.some((y) => y.mes === x.mes) && !usadas.has(x.mes)) clave = x.mes;
            if (usadas.has(clave)) { cont.pagosYaEstaban++; continue; }
            if (await insertar('aportePagos', { participacionId: p.id, tipo: a.tipo, clave, meses: x.mes ? [x.mes] : [], monto: x.monto, isr: 0, neto: x.monto,
              detalle: { titulo: `Portal anterior${x.periodoOriginal ? `: ${x.periodoOriginal}` : ''}`, fuente: 'portal-anterior', idOriginal: x.idOriginal, procesado: x.procesado, isrPct: 0 }, pagadoPor: actor.id, referencia: 'Pago registrado en el portal anterior' }, 'pagos')) usadas.add(clave);
          }
          // Lo pagable del historial sin pago registrado: solo si la administración dijo que ya se pagó.
          if (body.sinPago === 'pagado') {
            const pagos = await data.list('aportePagos', { participacionId: p.id });
            const historicos = new Set(periodos.filter((y) => y.fuente === 'historico').map((y) => y.mes));
            for (const x of await porPagarDe(p, periodos, pagos, cfgs[p.tipo])) {
              if (!x.meses.length || !x.meses.every((m) => historicos.has(m))) continue;
              if (await insertar('aportePagos', { participacionId: p.id, tipo: p.tipo, clave: x.clave, meses: x.meses, monto: x.monto, isr: 0, neto: x.monto,
                detalle: { titulo: x.titulo, fuente: 'portal-anterior', sinComprobante: true, isrPct: 0 }, pagadoPor: actor.id, referencia: 'Pagado en el portal anterior (sin comprobante registrado)' }, 'pagos')) cont.marcadosPagados++;
            }
          }
        }
      }
      await audit({ actorId: actor.id, action: 'aportes_historial_importado', entity: 'aporte_importacion', entityId: null, before: null, after: { huella, resumen: plan.resumen, ...cont, sinPago: body.sinPago } });
      return { ...vista, aplicado: cont };
    } finally { importando = false; }
  }

  /**
   * Corte "empezar desde cero" para los aportes mensuales y por rango: lo de antes de `mes` queda saldado.
   * Con aplicar=false solo muestra cuántos médicos y cuánto deja de figurar como pendiente. No borra nada.
   */
  async function corte(actor, { mes, motivo, aplicar = false, tipos = ['mensual', 'rango'] } = {}) {
    permitir(activo(actor) && ['administrador', 'gerencia'].includes(actor.role), 'Solo la administración o la gerencia hacen el corte de aportes.');
    if (!MES.test(String(mes ?? ''))) invalido({ mes: 'Elige el mes desde el que se empieza de cero.' });
    const ts = (Array.isArray(tipos) ? tipos : []).filter((t) => t === 'mensual' || t === 'rango');
    if (!ts.length) invalido({ tipos: 'Elige mensual, por rango o ambos.' });
    const cfgs = await cfgsTodas(); const medicos = new Map((await data.list('medicos')).map((m) => [m.id, m]));
    const parts = (await data.list('aporteParticipaciones')).filter((p) => ts.includes(p.tipo));
    const filas = [];
    for (const p of parts) {
      const antes = await resumen(p, cfgs, medicos);
      const despues = await resumen({ ...p, corteMes: mes }, cfgs, medicos);
      const quita = r2(antes.totales.porPagar + antes.totales.pendiente - despues.totales.porPagar - despues.totales.pendiente);
      filas.push({ participacionId: p.id, medico: antes.medico, tipo: p.tipo, antes: r2(antes.totales.porPagar + antes.totales.pendiente), despues: r2(despues.totales.porPagar + despues.totales.pendiente), quita, corteActual: p.corteMes ?? null });
    }
    const resumenCorte = { mes, tipos: ts, medicos: filas.length, conSaldo: filas.filter((f) => f.quita > 0).length, totalQuita: r2(filas.reduce((s2, f) => s2 + f.quita, 0)), filas: filas.sort((a2, b2) => b2.quita - a2.quita) };
    if (!aplicar) return resumenCorte;
    const m = String(motivo ?? '').trim();
    if (m.length < 5) invalido({ motivo: 'Escribe el motivo del corte (queda en el historial).' });
    const at = new Date().toISOString();
    for (const p of parts) {
      await data.update('aporteParticipaciones', p.id, { corteMes: mes, corteMotivo: m.slice(0, 300), cortePor: actor.id, corteAt: at });
      await audit({ actorId: actor.id, action: 'aporte_corte', entity: 'aporte_participacion', entityId: p.id, before: { corteMes: p.corteMes ?? null }, after: { corteMes: mes, motivo: m.slice(0, 300) } });
    }
    return { ...resumenCorte, aplicado: true };
  }

  return { noEsElMismo, elegirAportePorAsignar, quitarDePorAsignar, devolverAPorAsignar, crearFichaDeCuenta, verConfig, guardarConfig, guardarParticipacion, cambiarEstado, cambiarModalidad, previsualizar, cerrarMes, listar, detalle, pagar, acordarCiclo, mios, importarHistorial, enviarMensaje, corte, enlazarMedico, solicitarCambio, retirarSolicitud, porAsignar };
}
