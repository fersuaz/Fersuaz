// Entrar con Face ID o huella (llaves de acceso / WebAuthn), sin dependencias.
// El teléfono guarda una clave privada que nunca sale de él; aquí solo se guarda la clave PÚBLICA para comprobar la
// firma. No se guarda ni se recibe nada biométrico: Face ID solo desbloquea la llave en el propio teléfono.
// Cuenta como 2 factores: algo que tienes (el dispositivo) y algo que eres (la cara o la huella).
import { createHash, createHmac, createPublicKey, randomBytes, verify as verificarFirma } from 'node:crypto';
import { AuthError } from './auth.js';

const b64u = (b) => Buffer.from(b).toString('base64url');
const deB64u = (s) => Buffer.from(String(s ?? ''), 'base64url');
const sha256 = (b) => createHash('sha256').update(b).digest();

/** CBOR mínimo (lo que usan las llaves): enteros, bytes, texto, listas, mapas, booleanos y null. */
export function cbor(buf) {
  let i = 0;
  const largo = (info) => {
    if (info < 24) return info;
    if (info === 24) return buf[i++];
    if (info === 25) { const v = buf.readUInt16BE(i); i += 2; return v; }
    if (info === 26) { const v = buf.readUInt32BE(i); i += 4; return v; }
    if (info === 27) { const v = Number(buf.readBigUInt64BE(i)); i += 8; return v; }
    throw new Error('CBOR no válido');
  };
  const item = () => {
    if (i >= buf.length) throw new Error('CBOR incompleto');
    const b = buf[i++]; const tipo = b >> 5; const info = b & 31;
    if (tipo === 0) return largo(info);
    if (tipo === 1) return -1 - largo(info);
    if (tipo === 2) { const n = largo(info); const v = buf.subarray(i, i + n); i += n; return v; }
    if (tipo === 3) { const n = largo(info); const v = buf.subarray(i, i + n).toString('utf8'); i += n; return v; }
    if (tipo === 4) { const n = largo(info); const v = []; for (let k = 0; k < n; k++) v.push(item()); return v; }
    if (tipo === 5) { const n = largo(info); const v = new Map(); for (let k = 0; k < n; k++) { const key = item(); v.set(key, item()); } return v; }
    if (tipo === 7) { if (info === 20) return false; if (info === 21) return true; if (info === 22 || info === 23) return null; }
    throw new Error('CBOR no soportado');
  };
  const v = item();
  return { valor: v, fin: i };
}

/** Clave COSE (de la llave) → JWK para node:crypto. ES256 (-7) o RS256 (-257). */
export function coseAJwk(cose) {
  const kty = cose.get(1); const alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) return { alg, jwk: { kty: 'EC', crv: 'P-256', x: b64u(cose.get(-2)), y: b64u(cose.get(-3)) } };
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) } };
  throw new AuthError(422, 'Este dispositivo usa un tipo de llave que todavía no aceptamos.');
}

/** Datos del autenticador: hash del sitio, banderas, contador y (al registrar) la credencial y su clave. */
export function leerAuthData(ad) {
  if (ad.length < 37) throw new AuthError(422, 'Respuesta del dispositivo incompleta.');
  const flags = ad[32];
  const out = { rpIdHash: ad.subarray(0, 32), presente: Boolean(flags & 0x01), verificado: Boolean(flags & 0x04), contador: ad.readUInt32BE(33) };
  if (flags & 0x40) {
    const n = ad.readUInt16BE(53);
    out.credencial = ad.subarray(55, 55 + n);
    out.cose = cbor(ad.subarray(55 + n)).valor;
  }
  return out;
}

function revisarCliente(clientDataJSON, { tipo, desafio, origenes }) {
  let c; try { c = JSON.parse(deB64u(clientDataJSON).toString('utf8')); } catch { throw new AuthError(422, 'Respuesta del dispositivo no válida.'); }
  if (c.type !== tipo) throw new AuthError(422, 'Respuesta del dispositivo no válida.');
  if (c.challenge !== desafio) throw new AuthError(401, 'La solicitud venció. Intenta de nuevo.');
  if (!origenes.includes(c.origin)) throw new AuthError(401, 'Esta llave no es de FERSUAZ.NET.');
}

/** Registro de una llave nueva (pura). Devuelve { credencial, jwk, alg, contador }. */
export function verificarRegistro({ clientDataJSON, attestationObject }, { desafio, origenes, rpId }) {
  revisarCliente(clientDataJSON, { tipo: 'webauthn.create', desafio, origenes });
  const att = cbor(deB64u(attestationObject)).valor;
  const ad = leerAuthData(att.get('authData'));
  if (!ad.rpIdHash.equals(sha256(rpId))) throw new AuthError(401, 'Esta llave no es de FERSUAZ.NET.');
  if (!ad.presente || !ad.verificado) throw new AuthError(401, 'El dispositivo no confirmó con Face ID, huella o su código.');
  if (!ad.credencial) throw new AuthError(422, 'El dispositivo no envió la llave.');
  const { jwk, alg } = coseAJwk(ad.cose);
  return { credencial: b64u(ad.credencial), jwk, alg, contador: ad.contador };
}

/** Entrada con una llave guardada (pura). Devuelve el contador nuevo. */
export function verificarEntrada({ clientDataJSON, authenticatorData, signature }, { desafio, origenes, rpId, llave }) {
  revisarCliente(clientDataJSON, { tipo: 'webauthn.get', desafio, origenes });
  const adBuf = deB64u(authenticatorData);
  const ad = leerAuthData(adBuf);
  if (!ad.rpIdHash.equals(sha256(rpId))) throw new AuthError(401, 'Esta llave no es de FERSUAZ.NET.');
  if (!ad.presente || !ad.verificado) throw new AuthError(401, 'El dispositivo no confirmó con Face ID, huella o su código.');
  const firmado = Buffer.concat([adBuf, sha256(deB64u(clientDataJSON))]);
  const clave = createPublicKey({ key: llave.clavePublica, format: 'jwk' });
  if (!verificarFirma('sha256', firmado, clave, deB64u(signature))) throw new AuthError(401, 'No pudimos comprobar tu Face ID. Intenta de nuevo o entra con tu contraseña.');
  // Contador: si el dispositivo lo usa y no subió, puede ser una copia de la llave.
  const antes = Number(llave.contador) || 0;
  if ((ad.contador > 0 || antes > 0) && ad.contador <= antes) throw new AuthError(401, 'Esta llave parece copiada. Entra con tu contraseña y vuelve a activar Face ID.');
  return { contador: ad.contador };
}

/** Nombre del dispositivo para la lista de «Mi cuenta» (sin datos personales). */
export function nombreDispositivo(ua = '') {
  const u = String(ua);
  const so = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Macintosh|Mac OS X/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'Este dispositivo';
  const nav = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) && !/Chromium/.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : '';
  return nav ? `${so} · ${nav}` : so;
}

/** RP (el sitio) a partir de los orígenes permitidos: fersuaz.net sirve también a www.fersuaz.net. */
export function rpDe(origenes, explicito) {
  if (explicito) return explicito;
  const h = origenes.map((o) => { try { return new URL(o).hostname; } catch { return ''; } }).find((x) => x && x !== '127.0.0.1');
  return (h ?? 'localhost').replace(/^www\./, '');
}

export function createLlaves({ data, store, secreto, origenes, rpId, ahora = () => new Date() }) {
  const huella = (d) => createHmac('sha256', String(secreto)).update(`llave:${d}`).digest('hex');
  const VENCE_S = 300;

  async function nuevoDesafio(tipo, userId = null) {
    const d = b64u(randomBytes(32));
    await data.insert('desafiosAcceso', { hash: huella(d), tipo, userId, expira: new Date(ahora().getTime() + VENCE_S * 1e3).toISOString(), usadoEn: null });
    return d;
  }
  /** Un desafío vale una sola vez y por 5 minutos (también con 2 servidores: se marca en la base). */
  async function usarDesafio(clientDataJSON, tipo, userId = null) {
    let c; try { c = JSON.parse(deB64u(clientDataJSON).toString('utf8')); } catch { throw new AuthError(422, 'Respuesta del dispositivo no válida.'); }
    const [f] = await data.list('desafiosAcceso', { hash: huella(String(c.challenge ?? '')) });
    if (!f || f.tipo !== tipo || f.usadoEn || new Date(f.expira) < ahora() || (userId && f.userId !== userId)) throw new AuthError(401, 'La solicitud venció. Intenta de nuevo.');
    await data.update('desafiosAcceso', f.id, { usadoEn: ahora().toISOString() });
    return String(c.challenge);
  }

  return {
    rpId,
    /** Opciones para crear la llave en el dispositivo (con sesión iniciada). */
    async opcionesRegistro(u) {
      const desafio = await nuevoDesafio('registro', u.id);
      const existentes = await data.list('llavesAcceso', { userId: u.id });
      return {
        challenge: desafio, rp: { id: rpId, name: 'FERSUAZ.NET' },
        user: { id: b64u(Buffer.from(u.id)), name: u.email ?? u.username ?? u.id, displayName: u.fullName ?? 'FERSUAZ' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none', timeout: VENCE_S * 1000,
        excludeCredentials: existentes.map((k) => ({ type: 'public-key', id: k.credencial })),
      };
    },
    async registrar(u, cuerpo, ua) {
      // Con sesión iniciada, un 401 cerraría la sesión en el panel: los rechazos del dispositivo van como 422.
      let r;
      try { const desafio = await usarDesafio(cuerpo?.clientDataJSON, 'registro', u.id); r = verificarRegistro(cuerpo ?? {}, { desafio, origenes, rpId }); }
      catch (e) { if (e instanceof AuthError && e.status === 401) throw new AuthError(422, e.message); throw e; }
      const [ya] = await data.list('llavesAcceso', { credencial: r.credencial });
      if (ya) throw new AuthError(409, 'Face ID ya está activo en este dispositivo.');
      const k = await data.insert('llavesAcceso', { userId: u.id, credencial: r.credencial, clavePublica: r.jwk, alg: r.alg, contador: r.contador, nombre: nombreDispositivo(ua), transportes: Array.isArray(cuerpo?.transports) ? cuerpo.transports.slice(0, 5).map(String) : null, ultimoUso: null });
      await store.addAudit({ actorId: u.id, action: 'llave_acceso_activada', entity: 'user', entityId: u.id, after: { dispositivo: k.nombre } });
      return { id: k.id, credencial: k.credencial, nombre: k.nombre };
    },
    /** Opciones para entrar: sin decir quién (el dispositivo ofrece las llaves que tiene para FERSUAZ.NET). */
    async opcionesEntrada() { return { challenge: await nuevoDesafio('entrada'), rpId, userVerification: 'required', timeout: VENCE_S * 1000, allowCredentials: [] }; },
    async entrar(cuerpo) {
      const desafio = await usarDesafio(cuerpo?.clientDataJSON, 'entrada');
      const [llave] = await data.list('llavesAcceso', { credencial: String(cuerpo?.id ?? '') });
      if (!llave) throw new AuthError(401, 'Face ID no está activo para esta cuenta en este dispositivo. Entra con tu contraseña y actívalo en Mi cuenta.');
      const r = verificarEntrada(cuerpo, { desafio, origenes, rpId, llave });
      const u = await store.findUserById(llave.userId);
      if (!u || u.status !== 'activo') throw new AuthError(403, 'Tu cuenta no está activa. Contacta al administrador.');
      await data.update('llavesAcceso', llave.id, { contador: r.contador, ultimoUso: ahora().toISOString() });
      await store.addAudit({ actorId: u.id, action: 'ingreso', entity: 'user', entityId: u.id, after: { metodo: 'llave', dispositivo: llave.nombre } });
      return u;
    },
    async listar(u) { return (await data.list('llavesAcceso', { userId: u.id })).map((k) => ({ id: k.id, credencial: k.credencial, nombre: k.nombre, creada: k.createdAt, ultimoUso: k.ultimoUso ?? null })).sort((a, b) => String(b.creada).localeCompare(String(a.creada))); },
    async quitar(u, id) {
      const k = await data.get('llavesAcceso', String(id));
      if (!k || k.userId !== u.id) throw new AuthError(404, 'Ese dispositivo no está en tu cuenta.');
      await data.remove('llavesAcceso', k.id);
      await store.addAudit({ actorId: u.id, action: 'llave_acceso_quitada', entity: 'user', entityId: u.id, after: { dispositivo: k.nombre } });
      return { ok: true };
    },
  };
}
