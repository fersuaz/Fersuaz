import { POSITIONS, ROLES, SELF_REGISTERABLE } from './roles.js';
import { errorCorreo, sugerirCorreo } from './correo-forma.js';

// Teléfonos dominicanos: códigos 809, 829, 849 + 7 dígitos. Acepta +1, espacios y guiones.
const DO_PHONE_RE = /^(?:\+?1)?(809|829|849)\d{7}$/;

export function normalizeName(value) {
  return String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

export function normalizePhone(value) {
  return String(value ?? '').replace(/[\s\-().]/g, '');
}

/**
 * Valida una solicitud de registro. Devuelve { ok, data, errors }.
 * errors es un objeto { campo: mensaje } listo para mostrar en el formulario.
 */
/** Cargos de una cuenta de farmacia (rol dependiente). */
export const CARGOS_FARMACIA = Object.freeze(['Dependiente', 'Encargado']);
export const esEncargado = (u) => u?.role === ROLES.DEPENDIENTE && u?.position === 'Encargado';

export function validateRegistration(input = {}) {
  const errors = {};
  const fullName = normalizeName(input.fullName);
  const email = String(input.email ?? '').trim().toLowerCase();
  const phone = normalizePhone(input.phone);
  const role = String(input.role ?? '').trim().toLowerCase();
  const position = input.position ? normalizeName(input.position) : null;
  const password = String(input.password ?? '');

  if (fullName.length < 3) errors.fullName = 'Escribe tu nombre completo.';
  else if (fullName.length > 120) errors.fullName = 'El nombre no puede pasar de 120 caracteres.';

  if (!email) errors.email = 'Escribe un correo válido, por ejemplo nombre@fersuaz.net.';
  else if (errorCorreo(email)) { errors.email = errorCorreo(email); const sug = sugerirCorreo(email); if (sug) errors.emailSugerencia = sug; }
  // "Repite tu correo": atrapa los errores antes de la @ (chritopher en vez de christopher). Formularios viejos no lo envían.
  if (input.emailConfirm !== undefined && !errors.email && String(input.emailConfirm ?? '').trim().toLowerCase() !== email) {
    errors.emailConfirm = 'Los dos correos no son iguales. Escríbelo otra vez con cuidado.';
  }

  if (!phone) errors.phone = 'Escribe tu teléfono: 10 dígitos que empiecen por 809, 829 o 849.';
  else if (!DO_PHONE_RE.test(phone)) {
    errors.phone = 'Usa un teléfono dominicano de 10 dígitos que empiece por 809, 829 o 849.';
  }

  if (role === ROLES.ADMINISTRADOR) {
    errors.role = 'Las cuentas de administrador las crea el equipo de FERSUAZ.';
  } else if (!SELF_REGISTERABLE.includes(role)) {
    errors.role = 'Elige el tipo de usuario.';
  }

  if (role === ROLES.REPRESENTANTE) {
    if (!position || !POSITIONS.includes(position)) {
      errors.position = `Elige tu posición: ${POSITIONS.join(', ')}.`;
    }
  }

  // Dependiente: su farmacia se registra como texto pendiente de validación
  // hasta que exista el directorio de farmacias (no se inventan farmacias).
  const pharmacy = role === ROLES.DEPENDIENTE ? normalizeName(input.pharmacy) : null;
  const province = role === ROLES.DEPENDIENTE ? normalizeName(input.province) : null;
  // Cargo en la farmacia: Dependiente (vouchers) o Encargado (solo el reporte de ventas en Excel o PDF).
  // Sin cargo (formularios viejos): Dependiente.
  const cargoTxt = String(input.position ?? '').trim();
  const cargo = role === ROLES.DEPENDIENTE ? (cargoTxt ? CARGOS_FARMACIA.find((c) => c.toLowerCase() === cargoTxt.toLowerCase()) ?? null : 'Dependiente') : null;
  if (role === ROLES.DEPENDIENTE) {
    if (!cargo) errors.position = 'Elige tu cargo: Dependiente o Encargado.';
    if (pharmacy.length < 2) errors.pharmacy = 'Escribe el nombre de la farmacia donde trabajas.';
    if (province.length < 2) errors.province = 'Escribe la provincia de tu farmacia.';
  }

  if (password.length < 10) errors.password = 'La contraseña necesita al menos 10 caracteres.';
  else if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(password) || !/\d/.test(password)) {
    errors.password = 'La contraseña debe combinar letras y números.';
  } else if (password.length > 200) errors.password = 'La contraseña es demasiado larga.';

  // Sexo: define el saludo de los correos (Sr. o Sra.; en médicos, Dr. o Dra.). La pantalla lo pide siempre.
  const sexo = input.sexo == null || input.sexo === '' ? null : String(input.sexo).trim().toUpperCase();
  if (sexo !== null && !['F', 'M'].includes(sexo)) errors.sexo = 'Elige femenino o masculino.';

  if (input.acceptsPrivacy !== true) {
    errors.acceptsPrivacy = 'Debes aceptar la política de privacidad para continuar.';
  }

  const ok = Object.keys(errors).length === 0;
  return {
    ok,
    errors,
    data: ok
      ? { fullName, email, phone: phone || null, role, position: role === ROLES.REPRESENTANTE ? position : role === ROLES.DEPENDIENTE ? cargo : null, pharmacy, province, password, sexo }
      : null,
  };
}

/** Regla de contraseña (la misma del registro). Devuelve el mensaje de error o null. */
export function errorClave(password) {
  const p = String(password ?? '');
  if (p.length < 10) return 'La contraseña necesita al menos 10 caracteres.';
  if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(p) || !/\d/.test(p)) return 'La contraseña debe combinar letras y números.';
  if (p.length > 200) return 'La contraseña es demasiado larga.';
  return null;
}

/**
 * Latitud y longitud dentro de República Dominicana (con margen para Saona, Beata y la costa).
 * Devuelve { lat, lng } con 6 decimales o { error } en español.
 */
export const LIMITES_RD = { latMin: 17.3, latMax: 20.1, lngMin: -72.1, lngMax: -68.1 };
export function leerCoordenadas(lat0, lng0) {
  const num = (x) => (typeof x === 'number' ? x : /^\s*-?\d{1,3}(\.\d+)?\s*$/.test(String(x ?? '')) ? Number(x) : NaN);
  const lat = num(lat0); const lng = num(lng0);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { error: 'Escribe la latitud y la longitud con punto decimal, por ejemplo 19.4517, -70.6970.' };
  const L = LIMITES_RD;
  if (lat < L.latMin || lat > L.latMax || lng < L.lngMin || lng > L.lngMax) return { error: 'Esas coordenadas no están en República Dominicana. Revisa que la latitud vaya primero (cerca de 18 o 19) y la longitud después (negativa, cerca de -70).' };
  const r6 = (n) => Math.round(n * 1e6) / 1e6;
  return { lat: r6(lat), lng: r6(lng) };
}

/** Tratamiento para el saludo según el sexo: Sr./Sra. (o Dr./Dra. si es médico). null si no se sabe. */
export function tratamientoPorSexo(sexo, medico = false) {
  if (sexo === 'F') return medico ? 'Dra.' : 'Sra.';
  if (sexo === 'M') return medico ? 'Dr.' : 'Sr.';
  return null;
}
