/**
 * Salud del sistema (aprobado el 20/12/2026): guarda las pantallas lentas (más de 3 s) y los errores del servidor,
 * y cada mañana avisa a la administración si algo pasó del límite. Sin datos personales: la ruta va sin ids.
 */
import { hoyRD } from './periodos.js';
import { hostname } from 'node:os';

export const LENTA_MS = 3000;
// Avisos: desde cuántas pantallas lentas o errores en un día, y desde qué parte del límite de la base.
export const UMBRAL = { lentas: 10, errores: 5, base: 0.8 };

/** /api/vouchers/3f2a…/aprobar → /api/vouchers/:id/aprobar. Números y ids largos se vuelven :id. */
export function rutaSinIds(url) {
  return String(url).split('?')[0].split('/').map((p) => (/^[0-9a-f-]{16,}$/i.test(p) || /^\d+$/.test(p) || /^[A-Za-z0-9_-]{20,}$/.test(p) ? ':id' : p)).join('/').slice(0, 120);
}

/**
 * Causa de un error sin datos personales: tipo, mensaje sin correos, números largos ni valores entre comillas o
 * paréntesis, y el primer archivo:línea del código de la API. Ej.: "TypeError: x is not a function (medicos.js:120)".
 */
export function detalleError(err) {
  if (!err) return null;
  const msg = String(err.message ?? err).replace(/[^\s@]+@[^\s@]+/g, '[correo]').replace(/=\([^)]*\)/g, '=(…)').replace(/'[^']*'/g, "'…'").replace(/"[^"]*"/g, '"…"').replace(/\d{5,}/g, '[n]').replace(/\s+/g, ' ').trim();
  const linea = String(err.stack ?? '').split('\n').map((l) => l.match(/\/src\/([\w./-]+\.js):(\d+)/)).find(Boolean);
  return `${err.name ?? 'Error'}${err.code ? ` ${String(err.code).slice(0, 12)}` : ''}: ${msg.slice(0, 220)}${linea ? ` (${linea[1]}:${linea[2]})` : ''}`.slice(0, 300);
}

export function createSalud({ data, ahora = () => new Date(), limiteBaseGB = Number(process.env.SALUD_DB_LIMITE_GB) || 10, instancia = hostname() }) {
  const ultimo = new Map(); // una vez por minuto por ruta y tipo, para no llenar la tabla si algo falla en cadena

  function registrar({ metodo, url, estado, ms, detalle = null }) {
    if (!String(url).startsWith('/api/')) return;
    const tipo = estado >= 500 && estado !== 503 ? 'error' : ms > LENTA_MS ? 'lenta' : null; // 503: servicio externo (Google, vehículos)
    if (!tipo) return;
    const ruta = rutaSinIds(url); const clave = `${tipo}|${metodo}|${ruta}`; const t = ahora().getTime();
    if (t - (ultimo.get(clave) ?? 0) < 60e3) return;
    ultimo.set(clave, t);
    data.insert('saludEventos', { dia: hoyRD(ahora()), tipo, metodo, ruta, estado, ms: Math.round(ms), instancia, detalle: tipo === 'error' ? detalle : null }).catch((e) => console.error('Salud:', e.message));
  }

  /** Resumen de un día: lentas y errores por ruta (las peores primero) y el tamaño de la base. */
  async function resumen(dia) {
    const evs = await data.list('saludEventos', { dia });
    const porRuta = (tipo) => {
      const m = new Map();
      for (const e of evs.filter((x) => x.tipo === tipo)) { const k = `${e.metodo} ${e.ruta}`; const x = m.get(k) ?? { ruta: k, veces: 0, maxMs: 0, detalle: null }; x.veces++; x.maxMs = Math.max(x.maxMs, e.ms); if (e.detalle) x.detalle = e.detalle; m.set(k, x); }
      return [...m.values()].sort((a, b) => b.veces - a.veces || b.maxMs - a.maxMs);
    };
    const bytes = await data.tamanoBase?.();
    const limite = limiteBaseGB * 1024 ** 3;
    return { dia, lentas: porRuta('lenta'), errores: porRuta('error'), base: bytes == null ? null : { bytes, limite, uso: bytes / limite } };
  }

  /** Últimos errores del servidor (los 7 días más recientes), con su causa. */
  async function errores(dias = 7) {
    const desde = new Date(ahora().getTime() - dias * 864e5).toISOString().slice(0, 10);
    return (await data.list('saludEventos')).filter((e) => e.tipo === 'error' && e.dia >= desde)
      .sort((a, b) => String(b.createdAt ?? b.dia).localeCompare(String(a.createdAt ?? a.dia))).slice(0, 30)
      .map((e) => ({ cuando: e.createdAt ?? e.dia, ruta: `${e.metodo} ${e.ruta}`, estado: e.estado, detalle: e.detalle ?? null }));
  }

  /** Revisión diaria: resumen de ayer; avisa solo si algo pasó del umbral. Borra eventos de más de 30 días. */
  async function revisarDiario(hoy, notificarRoles) {
    const ayer = new Date(Date.parse(`${hoy}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
    const r = await resumen(ayer);
    const nL = r.lentas.reduce((t, x) => t + x.veces, 0); const nE = r.errores.reduce((t, x) => t + x.veces, 0);
    const problemas = [];
    if (nL >= UMBRAL.lentas) problemas.push(`${nL} pantallas tardaron más de 3 segundos. Las que más: ${r.lentas.slice(0, 3).map((x) => `${x.ruta} (${x.veces} veces, hasta ${(x.maxMs / 1000).toFixed(1)} s)`).join('; ')}.`);
    if (nE >= UMBRAL.errores) problemas.push(`${nE} errores del servidor. Los que más: ${r.errores.slice(0, 3).map((x) => `${x.ruta} (${x.veces} veces)`).join('; ')}.`);
    if (r.base && r.base.uso >= UMBRAL.base) problemas.push(`La base de datos usa ${(r.base.bytes / 1024 ** 3).toFixed(1)} GB de ${(r.base.limite / 1024 ** 3).toFixed(0)} GB (${Math.round(r.base.uso * 100)} %). Conviene ampliar el plan en DigitalOcean.`);
    if (problemas.length) {
      await notificarRoles(['administrador'], { tipo: 'salud_sistema', titulo: 'Salud de FERSUAZ.NET: hay algo que revisar', texto: `Resumen de ayer (${ayer}):\n\n${problemas.map((p) => `• ${p}`).join('\n')}\n\nEste aviso es automático. Pásalo a quien da soporte técnico a la plataforma.`, enlace: '#inicio' }, { conCorreo: true });
    }
    const viejo = new Date(Date.parse(`${hoy}T12:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
    for (const e of await data.list('saludEventos', { dia: { hasta: viejo } })) await data.remove('saludEventos', e.id);
    return { lentas: nL, errores: nE, usoBase: r.base ? Math.round(r.base.uso * 100) : null, aviso: problemas.length > 0 };
  }

  return { registrar, errores, resumen, revisarDiario };
}
