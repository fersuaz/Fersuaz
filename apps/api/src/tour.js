// Tour guiado del panel: cada persona decide si se le muestra al entrar (pausado o no).
// Se guarda por usuario en configuracion (clave tour:<id>), así vale en el teléfono y en la computadora.
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';

const clave = (id) => `tour:${id}`;

export function createTour({ data, now = () => new Date() }) {
  const activo = (u) => { if (!(u?.status === STATUS.ACTIVO)) throw new HttpError(403, 'Inicia sesión.'); };
  async function ver(actor) {
    activo(actor);
    const [x] = await data.list('configuracion', { clave: clave(actor.id) });
    return { pausado: Boolean(x?.valor?.pausado), version: x?.valor?.version ?? null };
  }
  async function guardar(actor, { pausado, version } = {}) {
    activo(actor);
    if (typeof pausado !== 'boolean') throw new HttpError(422, 'Indica si el tour queda pausado.');
    const valor = { pausado, version: Number.isInteger(version) ? version : null, at: new Date(now()).toISOString() };
    const [x] = await data.list('configuracion', { clave: clave(actor.id) });
    if (x) await data.update('configuracion', x.id, { valor, actualizadoPor: actor.id });
    else await data.insert('configuracion', { clave: clave(actor.id), valor, actualizadoPor: actor.id });
    return { pausado, version: valor.version };
  }
  return { ver, guardar };
}
