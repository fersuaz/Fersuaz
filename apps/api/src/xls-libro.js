// Lectura de Excel antiguo (.xls, BIFF8) sin dependencias, TODAS las hojas fila por fila (xls.js lee solo la primera).
// Un .xls es un «archivo compuesto» (CFB) con un flujo «Workbook» de registros BIFF. Aquí se leen las celdas de
// todas las hojas (texto compartido, números, RK, MULRK, etiquetas y fórmulas con resultado) fila por fila.

const FIN = 0xfffffffe;

/** Lee el flujo «Workbook» (o «Book») de un archivo compuesto. */
function flujoLibro(buf) {
  if (buf.length < 512 || buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) throw new Error('El archivo no es un Excel .xls válido.');
  const tam = 1 << buf.readUInt16LE(30); const tamMini = 1 << buf.readUInt16LE(32);
  const nFat = buf.readUInt32LE(44); const dirIni = buf.readUInt32LE(48); const corte = buf.readUInt32LE(56);
  const miniIni = buf.readUInt32LE(60); let difatSec = buf.readUInt32LE(68);
  const sector = (n) => 512 + n * tam;
  const fatSecs = [];
  for (let i = 0; i < 109 && fatSecs.length < nFat; i++) { const v = buf.readUInt32LE(76 + i * 4); if (v < FIN) fatSecs.push(v); }
  let vueltas = 0;
  while (fatSecs.length < nFat && difatSec < FIN && vueltas++ < 100000) {
    const base = sector(difatSec); const por = tam / 4 - 1;
    for (let i = 0; i < por && fatSecs.length < nFat; i++) { const v = buf.readUInt32LE(base + i * 4); if (v < FIN) fatSecs.push(v); }
    difatSec = buf.readUInt32LE(base + por * 4);
  }
  const fat = new Uint32Array(fatSecs.length * (tam / 4));
  fatSecs.forEach((s, i) => { const b = sector(s); for (let j = 0; j < tam / 4; j++) fat[i * (tam / 4) + j] = buf.readUInt32LE(b + j * 4); });
  const cadena = (ini, tabla, max) => { const out = []; let s = ini; while (s < FIN && out.length <= max) { out.push(s); s = tabla[s]; } return out; };
  const leerCadena = (ini, largo) => {
    const partes = cadena(ini, fat, Math.ceil(largo / tam) + 1).map((s) => buf.subarray(sector(s), sector(s) + tam));
    return Buffer.concat(partes).subarray(0, largo);
  };
  // Directorio: entradas de 128 bytes.
  const dir = leerCadena(dirIni, cadena(dirIni, fat, fat.length).length * tam);
  let raiz = null; let libro = null;
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const lnom = dir.readUInt16LE(o + 64); if (!lnom) continue;
    const nombre = dir.toString('utf16le', o, o + Math.max(0, lnom - 2));
    const ent = { tipo: dir[o + 66], ini: dir.readUInt32LE(o + 116), largo: dir.readUInt32LE(o + 120) };
    if (ent.tipo === 5) raiz = ent;
    if (ent.tipo === 2 && (nombre === 'Workbook' || nombre === 'Book')) libro = ent;
  }
  if (!libro) throw new Error('El .xls no tiene hojas de Excel.');
  if (libro.largo >= corte) return leerCadena(libro.ini, libro.largo);
  // Flujo pequeño: está en el mini flujo.
  const miniFat = []; for (const s of cadena(miniIni, fat, fat.length)) for (let j = 0; j < tam / 4; j++) miniFat.push(buf.readUInt32LE(sector(s) + j * 4));
  const mini = leerCadena(raiz.ini, raiz.largo);
  return Buffer.concat(cadena(libro.ini, miniFat, Math.ceil(libro.largo / tamMini) + 1).map((s) => mini.subarray(s * tamMini, (s + 1) * tamMini))).subarray(0, libro.largo);
}

/** Número RK de BIFF. */
function rk(v) {
  const div = v & 1; const ent = v & 2;
  let n;
  if (ent) n = v >> 2;
  else { const b = Buffer.alloc(8); b.writeUInt32LE(v & 0xfffffffc, 4); n = b.readDoubleLE(0); }
  return div ? n / 100 : n;
}
const numTxt = (n) => (Number.isInteger(n) ? String(n) : String(n));

/**
 * Recorre todas las hojas de un .xls. alFila(celdas, { hoja, num }) recibe las celdas como texto, en orden de fila.
 */
export function recorrerXls(buf, alFila) {
  const w = flujoLibro(buf);
  // Registros, uniendo cada uno con sus CONTINUE (0x003C) para el texto compartido.
  const sst = []; const hojas = [];
  let p = 0;
  const leerReg = (pos) => ({ tipo: w.readUInt16LE(pos), largo: w.readUInt16LE(pos + 2), datos: pos + 4 });
  // 1) Globales: SST y BOUNDSHEET.
  while (p + 4 <= w.length) {
    const r = leerReg(p);
    if (r.tipo === 0x0085) hojas.push(w.readUInt32LE(r.datos));
    if (r.tipo === 0x00fc) {
      const trozos = [w.subarray(r.datos, r.datos + r.largo)]; let q = r.datos + r.largo;
      while (q + 4 <= w.length && w.readUInt16LE(q) === 0x003c) { const l = w.readUInt16LE(q + 2); trozos.push(w.subarray(q + 4, q + 4 + l)); q += 4 + l; }
      leerSst(trozos, sst);
    }
    if (r.tipo === 0x000a) break; // EOF de los globales
    p = r.datos + r.largo;
  }
  if (!hojas.length) throw new Error('El .xls no tiene hojas.');
  // 2) Cada hoja: celdas por fila.
  hojas.forEach((ini, h) => {
    const filas = new Map(); let q = ini; let formulaPend = null;
    const poner = (fila, col, v) => { let f = filas.get(fila); if (!f) { f = []; filas.set(fila, f); } f[col] = v; };
    while (q + 4 <= w.length) {
      const r = leerReg(q); const d = r.datos;
      if (r.tipo === 0x000a) break;
      if (r.tipo === 0x00fd) poner(w.readUInt16LE(d), w.readUInt16LE(d + 2), sst[w.readUInt32LE(d + 6)] ?? '');
      else if (r.tipo === 0x0203) poner(w.readUInt16LE(d), w.readUInt16LE(d + 2), numTxt(w.readDoubleLE(d + 6)));
      else if (r.tipo === 0x027e) poner(w.readUInt16LE(d), w.readUInt16LE(d + 2), numTxt(rk(w.readInt32LE(d + 6))));
      else if (r.tipo === 0x00bd) {
        const fila = w.readUInt16LE(d); const c0 = w.readUInt16LE(d + 2); const n = (r.largo - 6) / 6;
        for (let i = 0; i < n; i++) poner(fila, c0 + i, numTxt(rk(w.readInt32LE(d + 4 + i * 6 + 2))));
      } else if (r.tipo === 0x0204) {
        const largo = w.readUInt16LE(d + 6); const flags = w[d + 8];
        poner(w.readUInt16LE(d), w.readUInt16LE(d + 2), flags & 1 ? w.toString('utf16le', d + 9, d + 9 + largo * 2) : w.toString('latin1', d + 9, d + 9 + largo));
      } else if (r.tipo === 0x0006) {
        const fila = w.readUInt16LE(d); const col = w.readUInt16LE(d + 2);
        if (w.readUInt16LE(d + 12) === 0xffff) { if (w[d + 6] === 0) formulaPend = [fila, col]; else poner(fila, col, ''); }
        else poner(fila, col, numTxt(w.readDoubleLE(d + 6)));
      } else if (r.tipo === 0x0207 && formulaPend) {
        const largo = w.readUInt16LE(d); const flags = w[d + 2];
        poner(formulaPend[0], formulaPend[1], flags & 1 ? w.toString('utf16le', d + 3, d + 3 + largo * 2) : w.toString('latin1', d + 3, d + 3 + largo));
        formulaPend = null;
      }
      q = d + r.largo;
    }
    for (const num of [...filas.keys()].sort((a, b) => a - b)) alFila(Array.from(filas.get(num), (x) => String(x ?? '').trim()), { hoja: h + 1, num: num + 1 });
  });
}

/** Tabla de texto compartido (SST), con cadenas que pueden partirse entre registros CONTINUE. */
export function leerSst(trozos, out) {
  let t = 0; let b = trozos[0]; let i = 8;
  const total = b.readUInt32LE(4);
  // Sin más trozos el texto está incompleto: se corta con un error claro en vez de quedarse dando vueltas.
  const sig = () => { if (t + 1 >= trozos.length) throw new Error('El texto del .xls está incompleto o dañado.'); t++; b = trozos[t]; i = 0; };
  const byte = () => { if (i >= b.length) sig(); return b[i++]; };
  const u16 = () => { const x = byte(); return x | (byte() << 8); };
  const u32 = () => (u16() | (u16() << 16)) >>> 0;
  for (let n = 0; n < total && t < trozos.length; n++) {
    if (i >= b.length) { if (t + 1 >= trozos.length) break; sig(); }
    const largo = u16(); let flags = byte();
    const rich = flags & 8 ? u16() : 0; const ext = flags & 4 ? u32() : 0;
    let s = ''; let quedan = largo;
    while (quedan > 0) {
      if (i >= b.length) { sig(); flags = b[i++]; } // al continuar, el primer byte dice si el resto es de 1 o 2 bytes
      const ancho = flags & 1 ? 2 : 1;
      const caben = Math.min(quedan, Math.floor((b.length - i) / ancho));
      // Un trozo que termina a medio carácter no avanza: se pasa al siguiente (antes se quedaba en un ciclo sin fin y colgaba el servidor).
      if (caben === 0) { sig(); flags = b[i++]; continue; }
      s += ancho === 2 ? b.toString('utf16le', i, i + caben * 2) : b.toString('latin1', i, i + caben);
      i += caben * ancho; quedan -= caben;
    }
    let saltar = rich * 4 + ext;
    while (saltar > 0) { if (i >= b.length) sig(); const k = Math.min(saltar, b.length - i); i += k; saltar -= k; }
    out.push(s);
  }
}
