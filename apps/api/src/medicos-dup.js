// Médicos repetidos en el catálogo y cómo unirlos en uno.
// Repetido: las mismas palabras del nombre en cualquier orden, sin títulos ni conectores ("Dra. Ana Pérez Gómez" y
// "PEREZ GOMEZ ANA"). Posible repetido: a uno le falta un apellido ("PEDRO ALCALA" y "Pedro Alcalá Martínez"), o
// tienen el mismo nombre pero están en provincias distintas (pueden ser dos personas: se revisa a mano).
// Unir: todo lo del repetido (recetas, vouchers, aportes, cuenta de banco, carteras) pasa al que se conserva;
// el repetido queda inactivo, no se borra, y queda en la auditoría.
import { AuthError as HttpError } from './auth.js';
import { claveMedico } from './aportes-importar.js';
import { POR_CONFIRMAR } from './medicos.js';

const mismaZona = (a, b) => a.provincia === b.provincia || a.provincia === POR_CONFIRMAR || b.provincia === POR_CONFIRMAR;

/** Grupos de repetidos entre los médicos activos. usos: Map id → { recetas, vouchers, aportes, cuenta }. */
export function gruposMedicosRepetidos(medicos, usos = new Map()) {
  const act = medicos.filter((m) => m.estado !== 'inactivo' && claveMedico(m.nombre));
  const fichas = act.map((m) => { const k = claveMedico(m.nombre); return { m, k, w: k.split(' ') }; });
  const porPalabra = new Map();
  for (const f of fichas) for (const t of f.w) { if (!porPalabra.has(t)) porPalabra.set(t, []); porPalabra.get(t).push(f); }
  const padre = new Map(act.map((m) => [m.id, m.id]));
  const raiz = (x) => { while (padre.get(x) !== x) x = padre.get(x); return x; };
  const razones = [];
  const distintos = (a, b) => (a.noEsMismo ?? []).includes(b.id) || (b.noEsMismo ?? []).includes(a.id);
  const unir = (a, b, motivo, exacto) => { if (distintos(a, b)) return; const ra = raiz(a.id); const rb = raiz(b.id); if (ra !== rb) padre.set(rb, ra); razones.push({ a: a.id, b: b.id, motivo, exacto }); };
  for (const f of fichas) {
    if (f.w.length < 2) continue;
    // Candidatos: los que comparten la palabra menos común de este nombre.
    const rara = f.w.reduce((x, t) => (porPalabra.get(t).length < porPalabra.get(x).length ? t : x), f.w[0]);
    for (const g of porPalabra.get(rara)) {
      if (g.m.id === f.m.id) continue;
      if (g.k === f.k) {
        if (g.m.id > f.m.id) mismaZona(f.m, g.m) ? unir(f.m, g.m, 'mismo nombre', true) : unir(f.m, g.m, 'mismo nombre en otra provincia', false);
        continue;
      }
      // A uno le falta una palabra: todas las del nombre corto están en el largo.
      if (f.w.length < g.w.length && f.w.every((t) => g.w.includes(t)) && mismaZona(f.m, g.m)) unir(f.m, g.m, 'nombre incompleto', false);
    }
  }
  const grupos = new Map();
  for (const m of act) { const r = raiz(m.id); if (!grupos.has(r)) grupos.set(r, []); grupos.get(r).push(m); }
  const uso = (m) => usos.get(m.id) ?? { recetas: 0, vouchers: 0, aportes: 0, cuenta: false };
  return [...grupos.values()].filter((g) => g.length > 1).map((items) => {
    const ids = new Set(items.map((m) => m.id));
    const rz = razones.filter((r) => ids.has(r.a));
    // Se conserva el que tiene cuenta en el portal, luego el de más historial, luego el validado, luego el más antiguo.
    const peso = (m) => { const u = uso(m); return (m.usuarioId ? 1e6 : 0) + (u.aportes * 1000) + u.recetas + u.vouchers + (u.cuenta ? 10 : 0) + (m.estado === 'validado' ? 1 : 0); };
    const conservar = [...items].sort((x, y) => peso(y) - peso(x) || String(x.createdAt ?? '').localeCompare(String(y.createdAt ?? '')))[0];
    return {
      exacto: rz.every((r) => r.exacto), motivo: [...new Set(rz.map((r) => r.motivo))].join(', '), conservar: conservar.id,
      items: items.map((m) => ({ id: m.id, nombre: m.nombre, especialidad: m.especialidad, centro: m.centro ?? null, provincia: m.provincia, municipio: m.municipio, estado: m.estado, usuarioId: m.usuarioId ?? null, telefono: m.telefono ?? null, ...uso(m) })),
    };
  }).sort((a, b) => Number(b.exacto) - Number(a.exacto) || a.items[0].nombre.localeCompare(b.items[0].nombre, 'es'));
}

/**
 * Fichas que pueden ser la misma persona que `med` (por ejemplo, el médico que se registró y su ficha importada del
 * Excel): comparten al menos dos palabras del nombre, o todas las del nombre más corto. Las más parecidas primero.
 */
export function parecidosA(med, medicos, limite = 5) {
  const w = new Set(claveMedico(med?.nombre ?? '').split(' ').filter(Boolean));
  if (!w.size) return [];
  const out = [];
  for (const m of medicos) {
    if (m.id === med.id || m.estado === 'inactivo' || m.fusionadoCon) continue;
    // La gestión ya dijo que no son la misma persona (en cualquiera de los dos sentidos).
    if ((med.noEsMismo ?? []).includes(m.id) || (m.noEsMismo ?? []).includes(med.id)) continue;
    const x = claveMedico(m.nombre).split(' ').filter(Boolean);
    if (!x.length) continue;
    const comunes = x.filter((t) => w.has(t)).length;
    const corto = Math.min(x.length, w.size);
    if (comunes < 2 && !(corto >= 2 && comunes === corto)) continue;
    out.push({ m, puntos: comunes / Math.max(x.length, w.size) + (mismaZona(med, m) ? 0.01 : 0) });
  }
  return out.sort((a, b) => b.puntos - a.puntos || a.m.nombre.localeCompare(b.m.nombre, 'es')).slice(0, limite).map((x) => x.m);
}

const COMPLETAR = ['centro', 'telefono', 'direccion', 'establecimientoId', 'lat', 'lng', 'lugares', 'tratamiento', 'aporteSolicitado', 'aporteConfirmado', 'aporteCambioTipo', 'aporteCambioMotivo', 'aporteCambioAt'];
const vacio = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);

export function createMedicosDup({ data, audit = async () => {} }) {
  async function usos() {
    const [recetas, vouchers, parts, cuentas] = await Promise.all([data.list('recetas'), data.list('vouchers'), data.list('aporteParticipaciones'), data.list('cuentasBanco')]);
    const u = new Map(); const de = (id) => { if (!u.has(id)) u.set(id, { recetas: 0, vouchers: 0, aportes: 0, cuenta: false }); return u.get(id); };
    for (const r of recetas) if (r.medicoId) de(r.medicoId).recetas++;
    for (const v of vouchers) if (v.medicoId) de(v.medicoId).vouchers++;
    for (const p of parts) de(p.medicoId).aportes++;
    for (const c of cuentas) if (c.medicoId) de(c.medicoId).cuenta = true;
    return u;
  }
  const gestion = (actor) => { if (!['administrador', 'gerencia'].includes(actor?.role)) throw new HttpError(403, 'Solo la administración o la gerencia unen médicos repetidos.'); };

  async function listar(actor) {
    gestion(actor);
    return { grupos: gruposMedicosRepetidos(await data.list('medicos'), await usos()) };
  }

  const sinMovimientos = async (p) => !(await data.list('aportePeriodos', { participacionId: p.id })).length && !(await data.list('aportePagos', { participacionId: p.id })).length;
  /** Une los repetidos de un grupo en el que se conserva. Devuelve lo que se movió. */
  async function unirUno(actor, conservarId, quitarIds, { auto = false, cerrarVacias = false } = {}) {
    const k = await data.get('medicos', String(conservarId));
    if (!k || k.estado === 'inactivo') throw new HttpError(404, 'El médico que se conserva ya no existe.');
    const quitar = [];
    for (const id of new Set(quitarIds)) { if (id === k.id) continue; const x = await data.get('medicos', String(id)); if (x && x.estado !== 'inactivo') quitar.push(x); }
    if (!quitar.length) return { unidos: 0 };
    // Lo que no se puede unir solo: dos cuentas del portal, o el mismo tipo de aporte en los dos.
    const partsK = await data.list('aporteParticipaciones', { medicoId: k.id });
    const tiposK = new Set(partsK.map((p) => p.tipo));
    for (const x of quitar) {
      if (x.usuarioId && k.usuarioId && x.usuarioId !== k.usuarioId) throw new HttpError(409, `${x.nombre} y ${k.nombre} tienen cada uno su cuenta en el portal. No se pueden unir aquí: desactiva una de las cuentas primero.`);
      for (const p of await data.list('aporteParticipaciones', { medicoId: x.id })) {
        if (tiposK.has(p.tipo) && !(cerrarVacias && (await sinMovimientos(p)))) throw new HttpError(409, `${x.nombre} y ${k.nombre} tienen los dos aporte ${p.tipo}. Revisa cuál es el bueno y cierra o corrige el otro antes de unirlos.`, { motivo: 'aporte_doble', vacio: await sinMovimientos(p) });
        tiposK.add(p.tipo);
      }
    }
    const movido = { recetas: 0, vouchers: 0, aportes: 0, cuentas: 0, carteras: 0, cuentasQuitadas: 0 };
    const nombreVoucher = `${k.nombre}${k.especialidad ? `, ${k.especialidad}` : ''}`;
    let cuentaK = (await data.list('cuentasBanco', { medicoId: k.id }))[0] ?? null;
    const ids = new Set(quitar.map((x) => x.id));
    for (const x of quitar) {
      for (const r of await data.list('recetas', { medicoId: x.id })) { await data.update('recetas', r.id, { medicoId: k.id }); movido.recetas++; }
      for (const v of await data.list('vouchers', { medicoId: x.id })) { await data.update('vouchers', v.id, { medicoId: k.id, medico: nombreVoucher }); movido.vouchers++; }
      for (const p of await data.list('aporteParticipaciones', { medicoId: x.id })) {
        // Solo con cerrarVacias: una participación vacía (sin meses ni pagos) de una modalidad que el conservado ya tiene
        // se cierra y se queda en el repetido.
        if (cerrarVacias && (await data.list('aporteParticipaciones', { medicoId: k.id, tipo: p.tipo })).length) {
          await data.update('aporteParticipaciones', p.id, { estadoManual: 'cerrado', motivo: `Duplicada: el médico se unió a ${k.nombre}.`, actualizadoPor: actor.id });
          continue;
        }
        await data.update('aporteParticipaciones', p.id, { medicoId: k.id }); movido.aportes++;
      }
      for (const c of await data.list('cuentasBanco', { medicoId: x.id })) {
        if (!cuentaK) { cuentaK = await data.update('cuentasBanco', c.id, { medicoId: k.id }); movido.cuentas++; continue; }
        // Ya tiene cuenta el que se conserva: la del repetido sobra (queda constancia en la auditoría, sin el número completo).
        await data.remove('cuentasBanco', c.id); movido.cuentasQuitadas++;
        await audit({ actorId: actor.id, action: 'cuenta_banco_medico_quitada', entity: 'medico', entityId: x.id, before: { banco: c.banco, tipo: c.tipo, numero: `…${String(c.numero ?? '').slice(-4)}` }, after: { motivo: `Médico repetido unido a ${k.nombre}` } });
      }
    }
    // Carteras de los representantes: el repetido pasa a ser el conservado, sin quedar dos veces.
    for (const z of await data.list('zonas')) {
      const meds = z.cartera?.medicos ?? [];
      if (!meds.some((m) => ids.has(m.medicoId))) continue;
      const vistos = new Set(); const nuevos = [];
      for (const m of meds) { const id = ids.has(m.medicoId) ? k.id : m.medicoId; if (vistos.has(id)) continue; vistos.add(id); nuevos.push(id === m.medicoId ? m : { ...m, medicoId: id, nombre: k.nombre }); }
      await data.update('zonas', z.id, { cartera: { ...z.cartera, medicos: nuevos } }); movido.carteras++;
    }
    // Datos que le faltan al conservado.
    const patch = {};
    for (const x of quitar) {
      for (const c of COMPLETAR) if (vacio(k[c]) && patch[c] == null && !vacio(x[c])) patch[c] = x[c];
      for (const c of ['especialidad', 'provincia', 'municipio']) if (k[c] === POR_CONFIRMAR && !patch[c] && x[c] && x[c] !== POR_CONFIRMAR) patch[c] = x[c];
      if (!k.placeId && !patch.placeId && x.placeId) patch.placeId = x.placeId;
      if (!k.usuarioId && !patch.usuarioId && x.usuarioId) patch.usuarioId = x.usuarioId;
      if (k.estado !== 'validado' && x.estado === 'validado') patch.estado = 'validado';
    }
    // El repetido queda inactivo; lo único (id de Google, cuenta del portal) pasa al conservado.
    for (const x of quitar) {
      await data.update('medicos', x.id, { estado: 'inactivo', ...(x.placeId && patch.placeId === x.placeId ? { placeId: null } : {}), ...(x.usuarioId && patch.usuarioId === x.usuarioId ? { usuarioId: null } : {}) });
      await audit({ actorId: actor.id, action: 'medico_repetido_unido', entity: 'medico', entityId: x.id, before: { nombre: x.nombre, estado: x.estado }, after: { conservado: k.id, conservadoNombre: k.nombre, automatico: auto } });
    }
    if (Object.keys(patch).length) await data.update('medicos', k.id, patch);
    await audit({ actorId: actor.id, action: 'medicos_unidos', entity: 'medico', entityId: k.id, after: { unidos: quitar.map((x) => ({ id: x.id, nombre: x.nombre })), movido, completado: Object.keys(patch), automatico: auto } });
    return { unidos: quitar.length, movido };
  }

  /** `auto`: solo los repetidos exactos (mismo nombre en la misma zona); los que choquen se saltan y se informan. */
  /** `cerrarVacias`: si los dos tienen el mismo tipo de aporte y el del repetido no tiene meses ni pagos, se cierra y se unen. */
  async function unir(actor, { auto = false, conservar, quitar = [], cerrarVacias = false } = {}) {
    gestion(actor);
    if (!auto) {
      const vigentes = gruposMedicosRepetidos(await data.list('medicos'), await usos());
      const g = vigentes.find((x) => x.items.some((m) => m.id === conservar));
      if (!g) throw new HttpError(422, 'Ese grupo de repetidos ya no existe. Vuelve a cargar la lista.');
      const enGrupo = new Set(g.items.map((m) => m.id));
      return unirUno(actor, conservar, (Array.isArray(quitar) ? quitar : []).filter((x) => enGrupo.has(x)), { cerrarVacias: cerrarVacias === true });
    }
    const grupos = gruposMedicosRepetidos(await data.list('medicos'), await usos()).filter((g) => g.exacto);
    let unidos = 0; const saltados = [];
    for (const g of grupos) {
      try { unidos += (await unirUno(actor, g.conservar, g.items.map((m) => m.id), { auto: true })).unidos; }
      catch (e) { if (e.status === 409) saltados.push(e.message); else throw e; }
    }
    return { unidos, grupos: grupos.length, saltados };
  }

  /**
   * "No son la misma persona": la gestión rechaza la unión de un grupo. Cada par queda marcado (en los dos médicos) y el
   * grupo deja de salir como repetido. No se borra ni se cambia ningún médico; queda en la auditoría.
   */
  async function separar(actor, { ids = [] } = {}) {
    gestion(actor);
    const unicos = [...new Set((Array.isArray(ids) ? ids : []).map(String))];
    if (unicos.length < 2 || unicos.length > 20) throw new HttpError(422, 'Elige el grupo de médicos que no son la misma persona.');
    const meds = await Promise.all(unicos.map((id) => data.get('medicos', id)));
    if (meds.some((m) => !m)) throw new HttpError(404, 'Uno de esos médicos ya no existe. Vuelve a cargar la lista.');
    for (const m of meds) {
      const lista = [...new Set([...(m.noEsMismo ?? []), ...unicos.filter((x) => x !== m.id)])];
      await data.update('medicos', m.id, { noEsMismo: lista });
    }
    await audit({ actorId: actor.id, action: 'medicos_no_son_el_mismo', entity: 'medico', entityId: unicos[0], after: { medicos: meds.map((m) => ({ id: m.id, nombre: m.nombre })) } });
    return { separados: unicos.length };
  }

  return { listar, unir, unirUno, separar };
}
