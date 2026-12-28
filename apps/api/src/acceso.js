/**
 * Revisar acceso: la administración escribe un correo o usuario y ve si la cuenta existe, su estado, los últimos
 * intentos de entrada (con el motivo de cada fallo, nunca la contraseña) y puede restablecer la contraseña.
 */
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';

const VEN = ['administrador', 'gerencia', 'supervisor'];
const CAMBIAN = ['administrador', 'gerencia'];
const ESTADO = { [STATUS.ACTIVO]: 'Activa', [STATUS.PENDIENTE]: 'Esperando aprobación', [STATUS.RECHAZADO]: 'Rechazada', [STATUS.INACTIVO]: 'Inactiva' };
const MOTIVO = { clave: 'Contraseña incorrecta', no_existe: 'No hay cuenta con ese correo o usuario', pendiente: 'Cuenta esperando aprobación', inactiva: 'Cuenta no activa' };
const ROL = { administrador: 'Administrador', gerencia: 'Gerencia', supervisor: 'Supervisor', representante: 'Representante', finanzas: 'Finanzas', dependiente: 'Dependiente', medico: 'Médico' };

/** Distancia de edición (para avisar de correos casi iguales, como un error al escribir). */
export function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

export function createAcceso({ store, altas, data }) {
  const puede = (a, roles) => a?.status === STATUS.ACTIVO && roles.includes(a.role);
  const norm = (t) => String(t ?? '').trim().toLowerCase();

  async function hashInicial() {
    const [c] = data ? await data.list('configuracion', { clave: 'clave_inicial' }) : [];
    return c?.valor?.hash ?? null;
  }
  const intentosDe = async (entityId) => (await store.listAudit({ entityId, actions: ['ingreso', 'ingreso_fallido'], limit: 15 }))
    .map((a) => ({ fecha: a.at, ok: a.action === 'ingreso', motivo: a.action === 'ingreso' ? 'Entró' : (MOTIVO[a.after?.motivo] ?? 'Falló'), escrito: a.after?.login ?? null }));

  async function ficha(u, inicial) {
    const intentos = await intentosDe(u.id);
    const cambios = await store.listAudit({ entityId: u.id, actions: ['clave_cambiada', 'clave_cambiada_cli', 'clave_inicial_asignada', 'clave_temporal_generada', 'clave_restablecida'], limit: 1 });
    const diag = [];
    if (u.status === STATUS.PENDIENTE) diag.push(`La cuenta espera aprobación: apruébala en ${['medico', 'dependiente'].includes(u.role) ? 'Equipo › Cuentas externas › Pendientes' : 'Pendientes'} para que pueda entrar. Mientras tanto le sale "Tu cuenta espera aprobación de la gerencia".`);
    else if (u.status !== STATUS.ACTIVO) diag.push(`La cuenta está ${String(ESTADO[u.status] ?? u.status).toLowerCase()}: no puede entrar hasta que se reactive.`);
    if (u.email && u.email !== u.email.trim().toLowerCase()) diag.push('El correo estaba guardado con mayúsculas o espacios. Ya no importa: el sistema lo encuentra igual.');
    const conInicial = Boolean(inicial && u.passwordHash === inicial);
    if (conInicial) diag.push('Tiene la contraseña inicial de FERSUAZ y aún no la ha cambiado.');
    else if (u.debeCambiarClave) diag.push('Tiene una contraseña temporal y debe cambiarla al entrar.');
    else if (u.status === STATUS.ACTIVO) diag.push('Su contraseña ya no es la inicial de FERSUAZ (la eligió al registrarse o la cambió). La inicial no le sirve: si no recuerda la suya, restablécela.');
    const fallas = intentos.filter((i) => !i.ok && i.motivo === MOTIVO.clave).length;
    if (fallas) diag.push(`${fallas} intento(s) reciente(s) con contraseña incorrecta. El sistema no bloquea por intentos fallidos.`);
    return {
      id: u.id, nombre: u.fullName, rol: ROL[u.role] ?? u.role, rolClave: u.role, posicion: u.position ?? null, estado: ESTADO[u.status] ?? u.status, activa: u.status === STATUS.ACTIVO,
      correo: u.email ?? null, usuario: u.username ?? null, creada: u.createdAt ?? null, debeCambiarClave: Boolean(u.debeCambiarClave), conClaveInicial: conInicial,
      ultimoCambioClave: cambios[0]?.at ?? null, ultimoIngreso: intentos.find((i) => i.ok)?.fecha ?? null, intentos, diagnostico: diag,
    };
  }

  const sinTilde = (t) => norm(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const digitos = (t) => String(t ?? '').replace(/\D/g, '').slice(-10);
  /** ¿El nombre tiene todas las palabras buscadas? ("liliana delgado" encuentra "Liliana Delgado Concepción"). */
  const coincideNombre = (nombre, palabras) => { const n = ` ${sinTilde(nombre)} `; return palabras.every((w) => n.includes(` ${w}`)); };

  /** Busca por correo o usuario (sin importar mayúsculas), y también por nombre o teléfono; avisa de correos casi iguales. */
  async function revisar(actor, login) {
    if (!puede(actor, VEN)) throw new HttpError(403, 'Solo la administración, la gerencia o la supervisión revisan accesos.');
    const id = norm(login);
    if (id.length < 3) throw new HttpError(422, 'Escribe el correo o el usuario.', { login: 'Escribe el correo o el usuario.' });
    const todos = await store.listUsers();
    let exactos = todos.filter((u) => norm(u.email) === id || norm(u.username) === id);
    // Sin correo ni usuario exacto: por nombre (todas las palabras) o por teléfono.
    const palabras = id.includes('@') ? [] : sinTilde(id).split(' ').filter((w) => w.length > 1);
    const tel = digitos(id); const porTel = !id.includes('@') && tel.length >= 7 && /^[\d\s()+-]+$/.test(id);
    let porNombre = false;
    if (!exactos.length && (porTel || (palabras.length >= 2 && id.includes(' ')))) {
      exactos = todos.filter((u) => (porTel ? digitos(u.phone).endsWith(tel) : coincideNombre(u.fullName, palabras))).slice(0, 8);
      porNombre = exactos.length > 0;
    }
    // Fichas de médico del catálogo SIN cuenta: el médico está en el catálogo pero nunca creó su cuenta.
    let fichasSinCuenta = [];
    if (data && (porTel || (palabras.length >= 2 && id.includes(' ')))) {
      fichasSinCuenta = (await data.list('medicos')).filter((m) => !m.usuarioId && !m.fusionadoCon && m.estado !== 'rechazado'
        && (porTel ? digitos(m.telefono).endsWith(tel) : coincideNombre(m.nombre, palabras)))
        .slice(0, 8).map((m) => ({ id: m.id, nombre: m.nombre, especialidad: m.especialidad ?? null, centro: m.centro ?? null, telefono: m.telefono ?? null, provincia: m.provincia ?? null }));
    }
    const inicial = await hashInicial();
    const parecidos = exactos.length ? [] : todos.filter((u) => {
      const e = norm(u.email); const n = norm(u.username);
      return (e && (distancia(e, id) <= 2 || (id.includes('@') && e.split('@')[0] === id.split('@')[0]))) || (n && distancia(n, id) <= 1);
    }).slice(0, 5);
    const busquedaPorNombre = porTel || (palabras.length >= 2 && id.includes(' '));
    const sinCuenta = exactos.length || busquedaPorNombre ? [] : (await intentosDe(id.slice(0, 120)));
    return {
      login: id,
      porNombre,
      fichasSinCuenta,
      cuentas: await Promise.all(exactos.map((u) => ficha(u, inicial))),
      parecidos: parecidos.map((u) => ({ nombre: u.fullName, correo: u.email ?? null, usuario: u.username ?? null, rol: ROL[u.role] ?? u.role, estado: ESTADO[u.status] ?? u.status })),
      intentosSinCuenta: sinCuenta,
      puedeRestablecer: puede(actor, CAMBIAN),
    };
  }

  /** Contraseña nueva (la inicial de FERSUAZ si está configurada, o una temporal) que la persona cambia al entrar. */
  async function restablecer(actor, id) {
    if (!puede(actor, CAMBIAN)) throw new HttpError(403, 'Solo la administración o la gerencia restablecen contraseñas.');
    const u = await store.findUserById(id);
    if (!u) throw new HttpError(404, 'La cuenta no existe.');
    if (u.id === actor.id) throw new HttpError(409, 'Tu propia contraseña se cambia en Mi cuenta.');
    if (u.role === 'administrador' && actor.role !== 'administrador') throw new HttpError(403, 'Solo la administración restablece la contraseña de un administrador.');
    const ini = await altas.claveInicial();
    // Restablecer el acceso también quita la verificación en 2 pasos: si no le llega el correo, así puede volver a entrar.
    await store.updateUser(u.id, { passwordHash: ini.passwordHash, debeCambiarClave: true, dosFactores: false });
    await store.addAudit({ actorId: actor.id, action: 'clave_restablecida', entity: 'user', entityId: u.id, after: { global: ini.global } });
    return { nombre: u.fullName, entraCon: u.email ?? u.username, usuario: u.username ?? null, ...altas.credenciales(u.username ?? u.email, ini) };
  }

  return { revisar, restablecer };
}
