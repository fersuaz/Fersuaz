// Con varios servidores de la API, las tareas automáticas (correos programados, limpiezas, MICM) deben correr en uno
// solo, o los correos saldrían repetidos. El "líder" es el servidor que tiene un candado de Postgres
// (pg_try_advisory_lock) en una conexión propia. Si ese servidor se cae, su conexión se cierra, el candado se suelta y
// el siguiente servidor que lo intente pasa a ser el líder. Sin base de datos (desarrollo), siempre es líder.
export const CLAVE_LIDER = 471_002_026; // número fijo y propio de FERSUAZ.NET para este candado

export function crearLider(pool, { clave = CLAVE_LIDER, log = console } = {}) {
  if (!pool) return async () => true;
  let cliente = null; let soyLider = false;
  const soltar = () => { try { cliente?.release(true); } catch { /* ya cerrado */ } cliente = null; soyLider = false; };
  return async function esLider() {
    if (soyLider && cliente) {
      try { await cliente.query('SELECT 1'); return true; } catch { soltar(); }
    }
    try {
      cliente ??= await pool.connect();
      cliente.on?.('error', () => soltar());
      const { rows } = await cliente.query('SELECT pg_try_advisory_lock($1) AS ok', [clave]);
      soyLider = rows[0]?.ok === true;
      if (soyLider) log.log('Este servidor corre las tareas automáticas.');
      else { cliente.release(); cliente = null; }
      return soyLider;
    } catch (e) { log.error('Candado de tareas:', e.message); soltar(); return false; }
  };
}
