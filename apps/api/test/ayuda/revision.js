// La revisión no aprueba vouchers ni recetas sin medicamentos, médico y establecimiento. Las pruebas que solo
// verifican otra cosa completan esos datos con un médico y un establecimiento de ejemplo antes de aprobar.
const cache = new WeakMap();
export async function datosEjemplo(data) {
  if (!cache.has(data)) {
    cache.set(data, (async () => {
      const est = await data.insert('establecimientos', { tipo: 'hospital', nombre: 'Hospital Ejemplo Revisión', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado', fuente: 'manual' });
      const med = await data.insert('medicos', { nombre: 'Dra. Ejemplo Revisión', especialidad: 'Pediatría', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado', fuente: 'manual' });
      return { establecimientoId: est.id, medicoId: med.id };
    })());
  }
  return cache.get(data);
}
/** Pone médico y establecimiento de ejemplo (si faltan) en un voucher o receta pendiente. tipo: 'vouchers' | 'recetas'. */
export async function completarRevision(data, call, token, tipo, id) {
  const x = await data.get(tipo, String(id));
  const d = await datosEjemplo(data);
  const body = { ...(x.medicoId ? {} : { medicoId: d.medicoId }), ...(x.establecimientoId ? {} : { establecimientoId: d.establecimientoId }) };
  if (!Object.keys(body).length) return;
  const r = await call('POST', `/api/${tipo}/${id}/completar`, body, token);
  if (r.status !== 200) throw new Error(`completar ${tipo} ${id}: ${r.status} ${JSON.stringify(r.body)}`);
}
