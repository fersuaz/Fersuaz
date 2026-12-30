// Reporte del lote de pagos (aprobado el 20/12/2026): lo listo para pagar separado en «con cuenta completa» y
// «pendientes de cuenta» (trazabilidad), en PDF y Excel, y envío automático a los correos de directivos.
// Nunca paga: solo informa. Los números de cuenta van completos (decisión de la gerencia, 20/12/2026: sin ellos no se
// puede pagar). Solo lo ven la administración, la gerencia, finanzas y los correos de directivos que ellos agregan.
import { AuthError as HttpError } from './auth.js';
import { pdfLotePagos } from './pdf-pagos.js';
import { libroXlsx } from './xlsx.js';
import { hoyRD } from './periodos.js';
import { errorCorreo } from './correo-forma.js';

const CLAVE = 'reporte_pagos_envio';
const CUANDO = ['lote', 'lote_y_pago'];
const EDITAN = ['administrador', 'gerencia', 'finanzas'];
const RD = (n) => `RD$ ${Number(n || 0).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const esCorreo = (c) => Boolean(c) && !errorCorreo(c);

/** Qué le falta a la cuenta de un beneficiario para poder pagarle (o null si está completa). */
export function faltaCuenta(x) {
  if (!x.conCuenta) return 'No tiene cuenta de banco';
  const f = [!x.numero && 'el número', !x.banco && 'el banco', !x.titular && 'el titular'].filter(Boolean);
  return f.length ? `Falta ${f.join(', ')} de la cuenta` : null;
}
/** Quién la agrega, para que finanzas sepa a quién recordarle. */
const quienAgrega = (x) => (x.tipo === 'dependiente' ? 'La dependiente, en «Mi cuenta de banco»' : x.tipo === 'farmacia' ? 'El encargado de la farmacia o finanzas' : 'El médico o finanzas');

/** Agrupa los pagos listos por banco: una hoja por banco con su total al final (nombres de hoja válidos para Excel). */
export function hojasPorBanco(listos) {
  const grupos = new Map();
  for (const f of listos) { const k = f.banco || 'Sin banco'; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(f); }
  const usados = new Set();
  return [...grupos].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'es')).map(([banco, fs]) => {
    let hoja = `Pagar en ${banco}`.replace(/[\\/?*:[\]]/g, ' ').slice(0, 31).trim(); let n = 2;
    while (usados.has(hoja)) hoja = `${hoja.slice(0, 28)} ${n++}`; usados.add(hoja);
    const total = Math.round(fs.reduce((t, f) => t + (Number(f.neto) || 0), 0) * 100) / 100;
    return { banco, hoja, total, filas: [...fs.map((f) => [f.beneficiario, f.identificacion ?? '', f.numero ? String(f.numero) : '', f.tipoCuenta ?? '', f.titular ?? '', f.neto, f.periodo]), ['Total', '', '', '', '', total, `${fs.length} pago${fs.length === 1 ? '' : 's'}`]] };
  });
}

export function createReporteLote({ data, users, finanzas, correo, notificar, audit, ahora = () => new Date() }) {
  const sistema = { id: null, role: 'finanzas', status: 'activo', fullName: 'FERSUAZ (automático)' };
  const permitir = (actor) => { if (!actor || actor.status !== 'activo' || !EDITAN.includes(actor.role)) throw new HttpError(403, 'Solo la administración, la gerencia o finanzas.'); };

  async function config() {
    const [c] = await data.list('configuracion', { clave: CLAVE });
    return { fila: c ?? null, correos: c?.valor?.correos ?? [], cuando: CUANDO.includes(c?.valor?.cuando) ? c.valor.cuando : 'lote', ultimoEnvio: c?.valor?.ultimoEnvio ?? null };
  }
  async function guardar(valor, actorId) {
    const { fila } = await config();
    if (fila) await data.update('configuracion', fila.id, { valor, actualizadoPor: actorId }); else await data.insert('configuracion', { clave: CLAVE, valor, actualizadoPor: actorId });
  }

  /** Lote de hoy: listos para pagar, separados en completos y pendientes de cuenta, con totales. */
  async function lote() {
    const r = await finanzas.reporte(sistema, { estado: 'por_pagar', tipo: 'todos' });
    const hoy = hoyRD(ahora());
    const dias = (f) => (f ? Math.max(0, Math.round((Date.parse(`${hoy}T12:00:00Z`) - Date.parse(`${f}T12:00:00Z`)) / 86400000)) : null);
    const filas = r.items.map((x) => ({ beneficiarioClave: x.beneficiarioClave, beneficiario: x.beneficiario, tipo: x.tipo, tipoNombre: x.tipoNombre, periodo: x.periodo,
      banco: x.banco, tipoCuenta: x.tipoCuenta, numero: x.numero ?? null, titular: x.titular ?? null, identificacion: x.identificacion ?? null,
      neto: r2(x.neto), falta: faltaCuenta(x), quien: quienAgrega(x), dias: dias(x.fechaAprobacion), perfil: x.perfil ?? null }));
    const listos = filas.filter((f) => !f.falta); const pendientes = filas.filter((f) => f.falta).sort((a, b) => (b.dias ?? 0) - (a.dias ?? 0));
    const suma = (xs) => r2(xs.reduce((t, f) => t + f.neto, 0));
    const [a, m] = hoy.split('-').map(Number);
    return { titulo: `Lote de pagos de ${MESES[m - 1]} ${a}`, fecha: hoy, listos, pendientes,
      totales: { listos: filas.length, netoListos: suma(filas), completos: listos.length, netoCompletos: suma(listos), pendientes: pendientes.length, netoPendientes: suma(pendientes) } };
  }

  /** PDF y Excel del lote. */
  async function archivos(l = null) {
    const x = l ?? await lote();
    const pdf = pdfLotePagos(x, { generado: ahora() });
    // Una hoja por banco del beneficiario (27 dic. 2026): finanzas sube cada hoja al portal de su banco.
    const porBanco = hojasPorBanco(x.listos);
    const xlsx = libroXlsx([
      { nombre: 'Resumen', columnas: [{ titulo: 'Concepto', ancho: 32 }, { titulo: 'Cantidad', ancho: 12 }, { titulo: 'Neto', ancho: 18, moneda: true }],
        filas: [['Listos para pagar', x.totales.listos, x.totales.netoListos], ['Con cuenta completa', x.totales.completos, x.totales.netoCompletos], ['Pendientes de cuenta', x.totales.pendientes, x.totales.netoPendientes],
          ...porBanco.map((b) => [`  ${b.banco}`, b.filas.length - 1, b.total])] },
      { nombre: 'Con cuenta completa', columnas: [{ titulo: 'Beneficiario', ancho: 34 }, { titulo: 'Tipo', ancho: 24 }, { titulo: 'Concepto', ancho: 42 }, { titulo: 'Banco', ancho: 18 }, { titulo: 'Tipo de cuenta', ancho: 16 }, { titulo: 'Número de cuenta', ancho: 20 }, { titulo: 'Titular', ancho: 30 }, { titulo: 'Cédula o RNC', ancho: 16 }, { titulo: 'Neto', ancho: 16, moneda: true }],
        filas: x.listos.map((f) => [f.beneficiario, f.tipoNombre, f.periodo, f.banco, f.tipoCuenta, f.numero ? String(f.numero) : '', f.titular ?? '', f.identificacion ?? '', f.neto]) },
      { nombre: 'Pendientes de cuenta', columnas: [{ titulo: 'Beneficiario', ancho: 34 }, { titulo: 'Tipo', ancho: 24 }, { titulo: 'Concepto', ancho: 42 }, { titulo: 'Qué falta', ancho: 34 }, { titulo: 'Lo agrega', ancho: 36 }, { titulo: 'Días esperando', ancho: 15 }, { titulo: 'Monto', ancho: 16, moneda: true }],
        filas: x.pendientes.map((f) => [f.beneficiario, f.tipoNombre, f.periodo, f.falta, f.quien, f.dias ?? '', f.neto]) },
      ...porBanco.map((b) => ({ nombre: b.hoja, columnas: [{ titulo: 'Beneficiario', ancho: 34 }, { titulo: 'Cédula o RNC', ancho: 16 }, { titulo: 'Número de cuenta', ancho: 20 }, { titulo: 'Tipo de cuenta', ancho: 16 }, { titulo: 'Titular', ancho: 30 }, { titulo: 'Monto', ancho: 16, moneda: true }, { titulo: 'Concepto', ancho: 42 }], filas: b.filas })),
    ]);
    const base = `Reporte-pagos-${x.fecha.slice(0, 7)}`;
    return { lote: x, pdf: { nombre: `${base}.pdf`, tipo: 'application/pdf', buf: pdf }, xlsx: { nombre: `${base}.xlsx`, tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buf: xlsx } };
  }

  /** Correo con el PDF y el Excel a la lista de directivos. `motivo`: lote | pago | prueba. */
  async function enviar(motivo = 'lote', { actorId = null } = {}) {
    const c = await config();
    if (!c.correos.length) return { enviados: 0, motivo: 'sin_correos' };
    if (!correo?.activo) return { enviados: 0, motivo: 'sin_correo_activo' };
    const { lote: l, pdf, xlsx } = await archivos();
    const t = l.totales;
    const asunto = `${motivo === 'prueba' ? '[Prueba] ' : ''}${motivo === 'pago' ? 'Pagos registrados' : 'Reporte de pagos'}: ${t.completos} listos, ${t.pendientes} pendientes de cuenta`;
    const texto = [
      'Hola,', '',
      motivo === 'pago' ? 'Finanzas registró pagos. Esto es lo que queda en el lote:' : `${l.titulo}: ${t.listos} pagos por ${RD(t.netoListos)}.`,
      `• Con cuenta completa: ${t.completos} (${RD(t.netoCompletos)}). Se pueden pagar.`,
      `• Pendientes de cuenta: ${t.pendientes} (${RD(t.netoPendientes)}). Esperan que agreguen o completen su cuenta.`,
      '', 'Adjuntamos el detalle en PDF y Excel, con las cuentas completas para hacer las transferencias. Es información confidencial: no la reenvíes fuera de la dirección y finanzas.', '', 'FERSUAZ.NET (aviso automático)',
    ].join('\n');
    let enviados = 0; const errores = [];
    for (const para of c.correos) {
      try { const r = await correo.enviar({ para, asunto, texto, adjuntos: [pdf, xlsx] }); if (r?.enviado !== false) enviados++; } catch (e) { errores.push({ para, error: String(e.message).slice(0, 160) }); }
    }
    await guardar({ correos: c.correos, cuando: c.cuando, ultimoEnvio: { fecha: ahora().toISOString(), motivo, enviados, errores: errores.length } }, actorId);
    if (audit) await audit({ actorId, action: 'reporte_pagos_enviado', entity: 'reporte', entityId: `lote:${l.fecha}`, after: { motivo, enviados, errores: errores.length, completos: t.completos, pendientes: t.pendientes } });
    return { enviados, errores, totales: t };
  }

  return {
    lote, archivos, enviar, config,
    async verConfig(actor) { permitir(actor); const c = await config(); return { correos: c.correos, cuando: c.cuando, ultimoEnvio: c.ultimoEnvio, correoActivo: Boolean(correo?.activo) }; },
    async guardarConfig(actor, { correos, cuando } = {}) {
      permitir(actor);
      const lista = [...new Set((Array.isArray(correos) ? correos : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
      const malos = lista.filter((x) => !esCorreo(x));
      if (malos.length) throw new HttpError(422, `Revisa ${malos.length === 1 ? 'este correo' : 'estos correos'}: ${malos.join(', ')}.`, { correos: 'Correo no válido.' });
      if (lista.length > 20) throw new HttpError(422, 'Hasta 20 correos.', { correos: 'Demasiados correos.' });
      const c = await config();
      const valor = { correos: lista, cuando: CUANDO.includes(cuando) ? cuando : c.cuando, ultimoEnvio: c.ultimoEnvio };
      await guardar(valor, actor.id);
      if (audit) await audit({ actorId: actor.id, action: 'reporte_pagos_correos', entity: 'configuracion', entityId: CLAVE, before: { correos: c.correos, cuando: c.cuando }, after: { correos: valor.correos, cuando: valor.cuando } });
      return this.verConfig(actor);
    },
    async prueba(actor) { permitir(actor); return enviar('prueba', { actorId: actor.id }); },
    async descargar(actor, tipo) { permitir(actor); const a = await archivos(); const f = tipo === 'xlsx' ? a.xlsx : a.pdf; return { tipo: f.tipo, buf: f.buf, cache: 'no-store' }; },
    /** Recordatorio a un pendiente de cuenta para que la agregue (campana y correo). */
    async recordar(actor, clave) {
      permitir(actor);
      const f = (await lote()).pendientes.find((x) => x.beneficiarioClave === clave);
      if (!f) throw new HttpError(404, 'Ese beneficiario no está pendiente de cuenta.');
      const msg = { tipo: 'cuenta_banco', titulo: 'Agrega tu cuenta de banco para recibir tu pago', texto: `Tienes ${RD(f.neto)} listos para pagar (${f.periodo}), pero ${f.falta.charAt(0).toLowerCase()}${f.falta.slice(1)}. Agrégala en FERSUAZ.NET y entra en el próximo pago.`, enlace: '#cuenta' };
      const ids = [];
      if (f.perfil?.tipo === 'dependiente' && f.perfil.id) ids.push(f.perfil.id);
      else if (f.perfil?.tipo === 'medico' && f.perfil.id) { const m = await data.get('medicos', f.perfil.id); if (m?.usuarioId) ids.push(m.usuarioId); }
      else if (f.perfil?.tipo === 'farmacia' && f.perfil.id) for (const u of await users.listUsers()) if (u.farmaciaId === f.perfil.id && u.position === 'Encargado' && u.status === 'activo') ids.push(u.id);
      for (const id of ids) await notificar(id, msg, { conCorreo: true });
      if (audit) await audit({ actorId: actor.id, action: 'cuenta_banco_recordada', entity: f.tipo, entityId: f.perfil?.id ?? clave, after: { avisados: ids.length } });
      return { avisados: ids.length, sinUsuario: ids.length === 0 };
    },
  };
}
