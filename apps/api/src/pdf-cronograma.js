// PDF del cronograma de trabajo con la identidad de Laboratorio FERSUAZ. Sin dependencias: escribe el PDF a mano.
// - Franja azul marino (#003463) con el logo oficial blanco (imagen del logo, sin redibujar).
// - Título, día, horario, lugar y la tabla de actividades con su horario; total al final.
// - Pie en cada página: datos del laboratorio y número de página.
// Fuentes: Helvetica y Helvetica Bold (estándar de PDF, codificación WinAnsi para las tildes y la ñ).
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

export const LOGO = (() => { try { return readFileSync(new URL('./datos/logo-fersuaz-blanco-navy.jpg', import.meta.url)); } catch { return null; } })();
export const A4 = { w: 595.28, h: 841.89 }; export const M = 42;
export const COLOR = { marino: [0, 52, 99], celeste: [48, 133, 172], tinta: [15, 42, 68], secundario: [82, 103, 122], linea: [199, 214, 227], panel: [233, 240, 246], blanco: [255, 255, 255] };

// Anchos de Helvetica (milésimas de em) para ASCII 32-126; las letras con tilde usan el de su letra base.
const ANCHOS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const base = (ch) => ch.normalize('NFD').replace(/[̀-ͯ]/g, '')[0] ?? ch;
/** Ancho de un texto en puntos. */
export function anchoTexto(t, size, negrita = false) {
  let w = 0;
  for (const ch of String(t)) { const c = base(ch).charCodeAt(0); w += c >= 32 && c <= 126 ? ANCHOS[c - 32] : 556; }
  return (w / 1000) * size * (negrita ? 1.06 : 1);
}
/** Parte un texto en líneas que caben en `ancho`. */
export function partir(t, size, ancho, negrita = false) {
  const out = [];
  for (const parrafo of String(t ?? '').split('\n')) {
    let linea = '';
    for (const pal of parrafo.split(/\s+/).filter(Boolean)) {
      const prueba = linea ? `${linea} ${pal}` : pal;
      if (anchoTexto(prueba, size, negrita) <= ancho) { linea = prueba; continue; }
      if (linea) out.push(linea);
      // Palabra más larga que la columna: se corta.
      let p = pal; while (anchoTexto(p, size, negrita) > ancho && p.length > 1) { let k = p.length - 1; while (k > 1 && anchoTexto(p.slice(0, k), size, negrita) > ancho) k--; out.push(p.slice(0, k)); p = p.slice(k); }
      linea = p;
    }
    out.push(linea);
  }
  return out.length ? out : [''];
}
// Texto a WinAnsi (cp1252) escapado para un string de PDF.
const WIN = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };
export function pdfStr(t) {
  let s = '';
  for (const ch of String(t)) {
    const c = ch.codePointAt(0); const b = c < 256 ? c : WIN[ch] ?? 0x3f;
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += `\\${String.fromCharCode(b)}`;
    else if (b < 32 || b > 126) s += `\\${b.toString(8).padStart(3, '0')}`;
    else s += String.fromCharCode(b);
  }
  return `(${s})`;
}
export const rgb = ([r, g, b]) => `${(r / 255).toFixed(3)} ${(g / 255).toFixed(3)} ${(b / 255).toFixed(3)}`;
/** Tamaño de un JPEG (marcador SOF). */
export function tamJpeg(buf) {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1]; const len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

/**
 * Pura (salvo leer el logo). `c`: la vista del cronograma (titulo, diaTxt, inicio, fin, lugar, periodoTxt, filas, totalTxt).
 * Devuelve un Buffer con el PDF.
 */
export function pdfCronograma(c, { generado = new Date() } = {}) {
  const paginas = []; let ops = []; let y = 0;
  const logo = LOGO ? tamJpeg(LOGO) : null;
  const texto = (t, x, yy, size, { negrita = false, color = COLOR.tinta } = {}) => ops.push(`BT /${negrita ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${x.toFixed(2)} ${yy.toFixed(2)} Td ${pdfStr(t)} Tj ET`);
  const rect = (x, yy, w, h, color) => ops.push(`${rgb(color)} rg ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  const linea = (x1, y1, x2, y2, color = COLOR.linea, grosor = 0.6) => ops.push(`${rgb(color)} RG ${grosor} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  const cabecera = () => {
    const alto = 74; rect(0, A4.h - alto, A4.w, alto, COLOR.marino);
    if (logo) { const w = 150; const h = (logo.h / logo.w) * w; ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${M} ${(A4.h - alto / 2 - h / 2).toFixed(2)} cm /Logo Do Q`); }
    else texto('FERSUAZ', M, A4.h - 46, 22, { negrita: true, color: COLOR.blanco });
    const et = 'CRONOGRAMA DE TRABAJO'; texto(et, A4.w - M - anchoTexto(et, 9, true), A4.h - 42, 9, { negrita: true, color: [143, 195, 219] });
    rect(0, A4.h - alto - 4, A4.w, 4, COLOR.celeste);
    y = A4.h - alto - 34;
  };
  const nuevaPagina = () => { if (ops.length) paginas.push(ops); ops = []; cabecera(); };
  const espacio = (h) => { if (y - h < 64) nuevaPagina(); };

  nuevaPagina();
  for (const l of partir(c.titulo, 18, A4.w - 2 * M, true)) { espacio(24); texto(l, M, y, 18, { negrita: true, color: COLOR.marino }); y -= 23; }
  y -= 4;
  const datos = [['Período', c.periodoTxt], ['Día', c.diaTxt], ['Horario', c.inicio ? `De ${c.inicio} a ${c.fin}` : null], ['Lugar', c.lugar], ['Duración total', c.totalTxt]].filter(([, v]) => v);
  for (const [k, v] of datos) {
    for (const [i, l] of partir(v, 11, A4.w - 2 * M - 100).entries()) { espacio(16); if (!i) texto(k, M, y, 10, { negrita: true, color: COLOR.secundario }); texto(l, M + 100, y, 11); y -= 15; }
  }
  // Anfitrión y presentador: nombre y, debajo, su posición.
  const pers = [['ANFITRIÓN', c.anfitrion], ['PRESENTADOR', c.presentador]].filter(([, p]) => p?.nombre);
  if (pers.length) {
    y -= 18; espacio(64); const ancho = (A4.w - 2 * M - 12) / 2;
    pers.forEach(([etq, p], i) => {
      const x = M + i * (ancho + 12);
      rect(x, y - 34, ancho, 48, COLOR.panel); rect(x, y - 34, 3, 48, COLOR.celeste);
      texto(etq, x + 12, y, 8, { negrita: true, color: COLOR.celeste });
      texto(partir(p.nombre, 11.5, ancho - 22, true)[0], x + 12, y - 15, 11.5, { negrita: true, color: COLOR.marino });
      if (p.posicion) texto(partir(p.posicion, 9.5, ancho - 22)[0], x + 12, y - 28, 9.5, { color: COLOR.secundario });
    });
    y -= 48;
  }
  y -= 8; linea(M, y, A4.w - M, y, COLOR.celeste, 1.2); y -= 22;

  // Tabla de actividades
  const conHorario = Boolean(c.inicio);
  const cols = conHorario ? [['#', 22], ['Actividad', 145], ['Tarea', 182], ['Tiempo', 56], ['Horario', 106]] : [['#', 22], ['Actividad', 170], ['Tarea', 263], ['Tiempo', 56]];
  const xs = []; let acc = M; for (const [, w] of cols) { xs.push(acc); acc += w; }
  const encabezado = () => {
    espacio(26); rect(M, y - 7, A4.w - 2 * M, 22, COLOR.panel);
    cols.forEach(([t], i) => texto(t, xs[i] + 5, y, 9.5, { negrita: true, color: COLOR.marino })); y -= 22;
  };
  encabezado();
  for (const f of c.filas ?? []) {
    const celdas = [[String(f.n)], partir(f.actividad, 10, cols[1][1] - 10, true), partir(f.tarea || '', 10, cols[2][1] - 10), [`${f.minutos} min`], ...(conHorario ? [partir(`${String(f.desde).replace(/ [ap]\. m\.$/, '')} a ${f.hasta}`, 10, cols[4][1] - 10)] : [])];
    const n = Math.max(...celdas.map((x) => x.length)); const alto = n * 13 + 8;
    if (y - alto < 64) { nuevaPagina(); encabezado(); }
    celdas.forEach((ls, i) => ls.forEach((l, j) => texto(l, xs[i] + 5, y - j * 13, 10, { negrita: i === 1, color: i === 0 ? COLOR.secundario : COLOR.tinta })));
    y -= alto - 8; linea(M, y - 4, A4.w - M, y - 4); y -= 14;
  }
  espacio(24); rect(M, y - 7, A4.w - 2 * M, 22, COLOR.panel);
  texto('Tiempo total', M + 5, y, 10, { negrita: true, color: COLOR.marino }); texto(c.totalTxt ?? '', xs[3] + 5, y, 10, { negrita: true, color: COLOR.marino });
  y -= 36;
  for (const l of partir('Este cronograma se envió desde FERSUAZ.NET. Ábrelo también en tu panel, en Cronogramas del equipo, para confirmar que lo viste.', 9, A4.w - 2 * M)) { espacio(14); texto(l, M, y, 9, { color: COLOR.secundario }); y -= 12; }
  paginas.push(ops);

  // Pie de cada página
  const fechaGen = new Intl.DateTimeFormat('es-DO', { timeZone: 'America/Santo_Domingo', day: 'numeric', month: 'long', year: 'numeric' }).format(generado);
  paginas.forEach((p, i) => {
    p.push(`${rgb(COLOR.linea)} RG 0.6 w ${M} 46 m ${(A4.w - M).toFixed(2)} 46 l S`);
    const izq = 'Laboratorio FERSUAZ · RNC 1-03-03243-5 · La Vega, República Dominicana';
    p.push(`BT /F1 8 Tf ${rgb(COLOR.secundario)} rg ${M} 32 Td ${pdfStr(izq)} Tj ET`);
    const der = `Generado el ${fechaGen} · Página ${i + 1} de ${paginas.length}`;
    p.push(`BT /F1 8 Tf ${rgb(COLOR.secundario)} rg ${(A4.w - M - anchoTexto(der, 8)).toFixed(2)} 32 Td ${pdfStr(der)} Tj ET`);
  });

  return ensamblarPdf(paginas);
}

/** Arma el PDF con las páginas (operaciones de dibujo de cada una), las fuentes Helvetica y el logo como /Logo. */
export function ensamblarPdf(paginas, { ancho = A4.w, alto = A4.h } = {}) {
  const objs = []; const add = (o) => { objs.push(o); return objs.length; };
  const catalogo = add(null); const pagesId = add(null);
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const logo = LOGO ? tamJpeg(LOGO) : null;
  const img = logo ? add({ dict: `<< /Type /XObject /Subtype /Image /Width ${logo.w} /Height ${logo.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${LOGO.length} >>`, stream: LOGO }) : null;
  const kids = [];
  for (const p of paginas) {
    const data = deflateSync(Buffer.from(p.join('\n'), 'latin1'));
    const cont = add({ dict: `<< /Length ${data.length} /Filter /FlateDecode >>`, stream: data });
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${ancho} ${alto}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${img ? ` /XObject << /Logo ${img} 0 R >>` : ''} >> /Contents ${cont} 0 R >>`));
  }
  objs[catalogo - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R /Lang (es-DO) >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const partes = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')]; let pos = partes[0].length; const offs = [];
  objs.forEach((o, i) => {
    offs.push(pos);
    const cab = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const cuerpo = typeof o === 'string' ? Buffer.from(`${o}\nendobj\n`, 'latin1') : Buffer.concat([Buffer.from(`${o.dict}\nstream\n`, 'latin1'), o.stream, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
    partes.push(cab, cuerpo); pos += cab.length + cuerpo.length;
  });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  partes.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalogo} 0 R >>\nstartxref\n${pos}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(partes);
}

/** Nombre de archivo seguro: "Cronograma - Reunión de cierre de diciembre de 2026.pdf". */
export const nombrePdf = (titulo) => `Cronograma - ${String(titulo).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)}.pdf`;
