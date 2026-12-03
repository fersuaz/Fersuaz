/**
 * Calendario de recetas del mes con meta diaria.
 * - Días de trabajo: lunes a viernes, sin feriados.
 * - Meta diaria = meta del mes ÷ días de trabajo del mes (redondeada hacia arriba, para no quedarse corto).
 * - Cuentan para la meta solo las recetas aprobadas (como en Mis metas); las pendientes se muestran aparte.
 * - "Esperado a hoy" = meta diaria × días de trabajo ya transcurridos (sin pasar de la meta del mes).
 */
const r2 = (n) => Math.round(n * 100) / 100;

export function diasDelMes(mes, feriados = []) {
  const [y, m] = mes.split('-').map(Number);
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const fer = new Map(feriados.filter((f) => String(f.fecha).startsWith(mes)).map((f) => [f.fecha, f.nombre]));
  return Array.from({ length: total }, (_, i) => {
    const fecha = `${mes}-${String(i + 1).padStart(2, '0')}`;
    const dow = new Date(`${fecha}T12:00:00Z`).getUTCDay();
    const feriado = fer.get(fecha) ?? null;
    return { fecha, dow, feriado, laborable: dow >= 1 && dow <= 5 && !feriado };
  });
}

export function calendarioRecetas({ mes, recetas = [], meta = null, feriados = [], hoy }) {
  const dias = diasDelMes(mes, feriados).map((d) => ({ ...d, aprobadas: 0, pendientes: 0, rechazadas: 0 }));
  const porFecha = new Map(dias.map((d) => [d.fecha, d]));
  for (const r of recetas) {
    const d = porFecha.get(String(r.fecha).slice(0, 10)); if (!d) continue;
    if (r.estado === 'aprobada') d.aprobadas++; else if (r.estado === 'rechazada') d.rechazadas++; else d.pendientes++;
  }
  const laborables = dias.filter((d) => d.laborable).length;
  const metaN = Number(meta) > 0 ? Number(meta) : null;
  const metaDiaria = metaN && laborables ? Math.ceil(metaN / laborables) : null;
  const transcurridos = dias.filter((d) => d.laborable && d.fecha <= hoy).length;
  const aprobadas = dias.reduce((s, d) => s + d.aprobadas, 0);
  const pendientes = dias.reduce((s, d) => s + d.pendientes, 0);
  const esperado = metaDiaria ? Math.min(metaN, metaDiaria * transcurridos) : null;
  for (const d of dias) {
    d.futuro = d.fecha > hoy; d.hoy = d.fecha === hoy;
    // Cumplido: aprobadas del día ≥ meta diaria. Solo para días de trabajo ya vividos (o hoy, si ya llegó).
    d.estadoMeta = !metaDiaria || !d.laborable ? null : d.aprobadas >= metaDiaria ? 'cumplido' : d.futuro || d.hoy ? null : d.aprobadas > 0 ? 'parcial' : 'sin';
  }
  return {
    mes, dias, meta: metaN, metaDiaria, diasLaborables: laborables, diasTranscurridos: transcurridos,
    aprobadas, pendientes, esperado, diferencia: esperado == null ? null : aprobadas - esperado,
    faltan: metaN == null ? null : Math.max(0, metaN - aprobadas),
    porDiaRestante: metaN == null ? null : (() => { const quedan = dias.filter((d) => d.laborable && d.fecha > hoy).length; return quedan ? Math.ceil(Math.max(0, metaN - aprobadas) / quedan) : null; })(),
    diasCumplidos: dias.filter((d) => d.estadoMeta === 'cumplido').length, promedioDiario: transcurridos ? r2(aprobadas / transcurridos) : 0,
  };
}
