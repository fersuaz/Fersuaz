// Lectura del formato Excel antiguo (.xls, BIFF8) sin dependencias: primera hoja, valores de celda.
// Es el formato que exporta el sistema de reportes de FERSUAZ ("Logros de Ventas: Territorios").
// Solo lee: celdas de texto y número (incluidas las fórmulas, con su último valor calculado). No ejecuta nada.
const FIN = 0xfffffffe; const LIBRE = 0xffffffff;
const MAX_SECTORES = 1 << 20;

/** Contenedor OLE (Compound File): devuelve el contenido de un flujo por nombre. */
function leerCFB(buf) {
  if (buf.length < 512 || buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) throw new Error('El archivo no es un Excel .xls válido.');
  const tSector = 1 << buf.readUInt16LE(0x1e); const tMini = 1 << buf.readUInt16LE(0x20);
  if (tSector !== 512 && tSector !== 4096) throw new Error('El archivo .xls tiene un formato interno no soportado.');
  const nFat = buf.readUInt32LE(0x2c); const dir0 = buf.readUInt32LE(0x30); const corte = buf.readUInt32LE(0x38);
  const mini0 = buf.readUInt32LE(0x3c); const difat0 = buf.readUInt32LE(0x44); const nDifat = buf.readUInt32LE(0x48);
  const sector = (n) => { const ini = (n + 1) * tSector; if (ini + tSector > buf.length) throw new Error('El archivo .xls está incompleto.'); return buf.subarray(ini, ini + tSector); };
  // Tabla de sectores (FAT): los primeros 109 en la cabecera, el resto en la cadena DIFAT.
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) { const v = buf.readUInt32LE(0x4c + i * 4); if (v !== LIBRE) fatSecs.push(v); }
  for (let d = difat0, k = 0; d !== FIN && d !== LIBRE && k < nDifat && fatSecs.length < nFat; k++) {
    const s = sector(d); const porSector = tSector / 4 - 1;
    for (let i = 0; i < porSector && fatSecs.length < nFat; i++) { const v = s.readUInt32LE(i * 4); if (v !== LIBRE) fatSecs.push(v); }
    d = s.readUInt32LE(porSector * 4);
  }
  const fat = []; for (const f of fatSecs) { const s = sector(f); for (let i = 0; i < tSector; i += 4) fat.push(s.readUInt32LE(i)); }
  const cadena = (ini, tabla) => { const out = []; const vistos = new Set(); for (let n = ini; n !== FIN && n !== LIBRE; n = tabla[n]) { if (vistos.has(n) || n >= tabla.length || out.length > MAX_SECTORES) throw new Error('El archivo .xls está dañado.'); vistos.add(n); out.push(n); } return out; };
  const flujo = (ini) => Buffer.concat(cadena(ini, fat).map(sector));
  const dir = flujo(dir0);
  const entradas = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const len = dir.readUInt16LE(o + 0x40); const tipo = dir[o + 0x42];
    if (!tipo || len < 2) continue;
    entradas.push({ nombre: dir.subarray(o, o + len - 2).toString('utf16le'), tipo, inicio: dir.readUInt32LE(o + 0x74), tam: dir.readUInt32LE(o + 0x78) });
  }
  const raiz = entradas.find((e) => e.tipo === 5);
  let miniFat = null; let miniDatos = null;
  const leer = (e) => {
    if (e.tam >= corte) return flujo(e.inicio).subarray(0, e.tam);
    miniFat ??= (() => { const t = []; if (mini0 !== FIN) for (const n of cadena(mini0, fat)) { const s = sector(n); for (let i = 0; i < tSector; i += 4) t.push(s.readUInt32LE(i)); } return t; })();
    miniDatos ??= raiz ? flujo(raiz.inicio) : Buffer.alloc(0);
    return Buffer.concat(cadena(e.inicio, miniFat).map((n) => miniDatos.subarray(n * tMini, (n + 1) * tMini))).subarray(0, e.tam);
  };
  return (nombre) => { const e = entradas.find((x) => x.tipo === 2 && x.nombre.toLowerCase() === nombre.toLowerCase()); return e ? leer(e) : null; };
}

/** Fecha en que se generó el archivo (propiedades del documento), si la trae. FILETIME → ISO. */
export function fechaCreacionXls(buf) {
  try {
    const si = leerCFB(buf)('\u0005SummaryInformation');
    if (!si || si.length < 48) return null;
    const off = si.readUInt32LE(44);
    const n = si.readUInt32LE(off + 4);
    let mejor = null;
    for (let i = 0; i < n; i++) {
      const id = si.readUInt32LE(off + 8 + i * 8); const o = off + si.readUInt32LE(off + 12 + i * 8);
      if (si.readUInt32LE(o) !== 0x40) continue; // VT_FILETIME
      const ft = si.readBigUInt64LE(o + 4); if (!ft) continue;
      const ms = Number(ft / 10000n) - 11644473600000;
      if (id === 0x0c || id === 0x0d) { const d = new Date(ms); if (d.getUTCFullYear() > 2000 && (!mejor || id === 0x0c)) mejor = d.toISOString(); }
    }
    return mejor;
  } catch { return null; }
}
/** Número RK de BIFF (entero o doble comprimido). */
function rk(v) {
  const div100 = v & 1; let n;
  if (v & 2) n = v >> 2; else { const b = Buffer.alloc(8); b.writeInt32LE(v & 0xfffffffc, 4); n = b.readDoubleLE(0); }
  return div100 ? n / 100 : n;
}

/** Lee un texto BIFF8 que puede seguir en registros CONTINUE (cada trozo empieza con su propio indicador). */
function lectorTexto(trozos) {
  let t = 0; let o = 0;
  const quedan = () => trozos[t].length - o;
  const avanzar = () => { t++; o = 0; if (t >= trozos.length) throw new Error('Texto incompleto en el .xls.'); };
  const u8 = () => { if (!quedan()) avanzar(); return trozos[t][o++]; };
  const u16 = () => { if (quedan() < 2) avanzar(); const v = trozos[t].readUInt16LE(o); o += 2; return v; };
  const u32 = () => { if (quedan() < 4) avanzar(); const v = trozos[t].readUInt32LE(o); o += 4; return v; };
  const saltar = (n) => { while (n > 0) { if (!quedan()) avanzar(); const k = Math.min(n, quedan()); o += k; n -= k; } };
  function texto() {
    const n = u16(); let flags = u8(); const rico = flags & 8; const ext = flags & 4;
    const nRich = rico ? u16() : 0; const nExt = ext ? u32() : 0;
    let s = ''; let falta = n;
    while (falta > 0) {
      if (!quedan()) { avanzar(); flags = trozos[t][o++]; }
      const ancho = flags & 1 ? 2 : 1; const k = Math.min(falta, Math.floor(quedan() / ancho));
      if (!k) { avanzar(); flags = trozos[t][o++]; continue; }
      const b = trozos[t].subarray(o, o + k * ancho); s += ancho === 2 ? b.toString('utf16le') : b.toString('latin1'); o += k * ancho; falta -= k;
    }
    saltar(nRich * 4 + nExt);
    return s;
  }
  return { texto, u32 };
}

/** Filas de la primera hoja de un .xls: [{ num, celdas: [..] }] con texto o número. */
export function leerXls(buf) {
  const abrir = leerCFB(buf);
  const wb = abrir('Workbook') ?? abrir('Book');
  if (!wb) throw new Error('El archivo .xls no tiene libro de Excel.');
  const regs = [];
  for (let o = 0; o + 4 <= wb.length;) { const tipo = wb.readUInt16LE(o); const len = wb.readUInt16LE(o + 2); regs.push({ tipo, datos: wb.subarray(o + 4, o + 4 + len) }); o += 4 + len; }
  let sst = []; const hojas = [];
  for (let i = 0; i < regs.length; i++) {
    const r = regs[i];
    if (r.tipo === 0x0085) hojas.push(r.datos.readUInt32LE(0));
    if (r.tipo === 0x00fc) {
      const trozos = [r.datos]; while (regs[i + 1]?.tipo === 0x003c) trozos.push(regs[++i].datos);
      const lt = lectorTexto(trozos); lt.u32(); const unicos = lt.u32();
      sst = Array.from({ length: unicos }, () => lt.texto());
    }
  }
  if (!hojas.length) throw new Error('El archivo .xls no tiene hojas.');
  // Ubicar la primera hoja por su posición en el flujo.
  let pos = 0; let i0 = -1;
  for (let i = 0; i < regs.length; i++) { if (pos === hojas[0]) { i0 = i; break; } pos += 4 + regs[i].datos.length; }
  if (i0 < 0) throw new Error('No se encontró la primera hoja del .xls.');
  const celdas = new Map();
  const poner = (f, c, v) => { if (f > 65535 || c > 255) return; if (!celdas.has(f)) celdas.set(f, []); celdas.get(f)[c] = v; };
  let anterior = null;
  for (let i = i0 + 1; i < regs.length; i++) {
    const { tipo, datos: d } = regs[i];
    if (tipo === 0x000a) break;
    if (tipo === 0x00fd) poner(d.readUInt16LE(0), d.readUInt16LE(2), sst[d.readUInt32LE(6)] ?? '');
    else if (tipo === 0x0203) poner(d.readUInt16LE(0), d.readUInt16LE(2), d.readDoubleLE(6));
    else if (tipo === 0x027e) poner(d.readUInt16LE(0), d.readUInt16LE(2), rk(d.readInt32LE(6)));
    else if (tipo === 0x00bd) { const f = d.readUInt16LE(0); let c = d.readUInt16LE(2); for (let o = 4; o + 6 <= d.length - 2; o += 6) poner(f, c++, rk(d.readInt32LE(o + 2))); }
    else if (tipo === 0x0204) { const lt = lectorTexto([d.subarray(6)]); poner(d.readUInt16LE(0), d.readUInt16LE(2), lt.texto()); }
    else if (tipo === 0x0006) {
      const f = d.readUInt16LE(0); const c = d.readUInt16LE(2);
      if (d.readUInt16LE(12) !== 0xffff) poner(f, c, d.readDoubleLE(6));
      else if (d[6] === 0) anterior = { f, c }; // el texto viene en el registro STRING siguiente
      else if (d[6] === 1) poner(f, c, d[8] ? 'VERDADERO' : 'FALSO');
    } else if (tipo === 0x0207 && anterior) { const lt = lectorTexto([d]); poner(anterior.f, anterior.c, lt.texto()); anterior = null; }
  }
  return [...celdas.entries()].sort((a, b) => a[0] - b[0]).map(([f, cs]) => ({ num: f + 1, celdas: Array.from(cs, (v) => (v === undefined ? '' : v)) }));
}
