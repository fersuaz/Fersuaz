// Memoria de corto plazo para reportes pesados (Movimiento por territorio, Proyección, KPI).
// Un reporte guardado vale mientras nadie escriba nada en la base de datos (data.version) y como máximo `ttl` ms (20 s).
// Así nunca muestra datos viejos en este servidor; entre varios servidores, a lo sumo `ttl` de atraso.
export function crearMemoria({ data, ttl = 20_000, max = 200, ahora = () => Date.now() } = {}) {
  const m = new Map();
  return async function recordar(clave, fn) {
    const v = data.version ?? 0; const t = ahora();
    const x = m.get(clave);
    if (x && x.version === v && t - x.en < ttl) return x.valor;
    const valor = await fn();
    m.delete(clave); m.set(clave, { valor, version: data.version ?? 0, en: t });
    if (m.size > max) m.delete(m.keys().next().value); // el más viejo
    return valor;
  };
}

/**
 * Memoria compartida para datos de un mes que muchos usuarios piden a la vez (recetas para alertas, líneas de KPI).
 * Misma regla que arriba: vale mientras no haya escrituras en este servidor y como máximo `ttl`. Si varios piden
 * lo mismo al mismo tiempo, se calcula una sola vez.
 */
export function memoriaCompartida({ data, ttl = 15_000, max = 50, ahora = () => Date.now() } = {}) {
  const m = new Map();
  return function compartir(clave, fn) {
    const v = data.version ?? 0; const t = ahora(); const x = m.get(clave);
    if (x && x.version === v && t - x.en < ttl) return x.promesa;
    const promesa = Promise.resolve().then(fn);
    m.delete(clave); m.set(clave, { promesa, version: v, en: t });
    promesa.catch(() => m.delete(clave));
    if (m.size > max) m.delete(m.keys().next().value);
    return promesa;
  };
}
