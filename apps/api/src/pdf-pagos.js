// PDF del lote de pagos (horizontal) con la identidad de Laboratorio FERSUAZ: resumen, listos con cuenta completa y
// pendientes de cuenta (para trazabilidad). Mismo armado que el PDF del cronograma: sin dependencias.
import { LOGO, COLOR, M, pdfStr, rgb, tamJpeg, anchoTexto, partir, ensamblarPdf } from './pdf-cronograma.js';

const H = { w: 841.89, h: 595.28 }; // A4 horizontal
const RD = (n) => `RD$ ${Number(n || 0).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const N = (n) => Number(n || 0).toLocaleString('es-DO');

/**
 * Pura (salvo el logo). `l`: { titulo, generado, listos: [...], pendientes: [...], totales }.
 * Cada fila: { beneficiario, tipoNombre, periodo, banco, tipoCuenta, numero, titular, identificacion, neto, falta, dias }.
 */
export function pdfLotePagos(l, { generado = new Date() } = {}) {
  const paginas = []; let ops = []; let y = 0;
  const logo = LOGO ? tamJpeg(LOGO) : null;
  const texto = (t, x, yy, size, { negrita = false, color = COLOR.tinta } = {}) => ops.push(`BT /${negrita ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${x.toFixed(2)} ${yy.toFixed(2)} Td ${pdfStr(t)} Tj ET`);
  const der = (t, xFin, yy, size, op = {}) => texto(t, xFin - anchoTexto(t, size, op.negrita), yy, size, op);
  const rect = (x, yy, w, h, color) => ops.push(`${rgb(color)} rg ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  const linea = (x1, y1, x2, y2, color = COLOR.linea, g = 0.6) => ops.push(`${rgb(color)} RG ${g} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  const cabecera = () => {
    const alto = 60; rect(0, H.h - alto, H.w, alto, COLOR.marino);
    if (logo) { const w = 130; const h = (logo.h / logo.w) * w; ops.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${M} ${(H.h - alto / 2 - h / 2).toFixed(2)} cm /Logo Do Q`); }
    else texto('FERSUAZ', M, H.h - 38, 20, { negrita: true, color: COLOR.blanco });
    der('REPORTE DE PAGOS', H.w - M, H.h - 35, 9, { negrita: true, color: [143, 195, 219] });
    rect(0, H.h - alto - 4, H.w, 4, COLOR.celeste);
    y = H.h - alto - 30;
  };
  const nueva = () => { if (ops.length) paginas.push(ops); ops = []; cabecera(); };
  const espacio = (h) => { if (y - h < 56) { nueva(); return true; } return false; };

  nueva();
  texto(l.titulo, M, y, 17, { negrita: true, color: COLOR.marino }); y -= 26;
  // Resumen en tres cajas
  const t = l.totales; const ancho = (H.w - 2 * M - 24) / 3;
  [['Listos para pagar', `${N(t.listos)}`, RD(t.netoListos)], ['Con cuenta completa', `${N(t.completos)}`, `${RD(t.netoCompletos)} · se pueden pagar`], ['Pendientes de cuenta', `${N(t.pendientes)}`, `${RD(t.netoPendientes)} · esperan su cuenta`]]
    .forEach(([k, n, s], i) => {
      const x = M + i * (ancho + 12); const alerta = i === 2 && t.pendientes > 0;
      rect(x, y - 44, ancho, 56, COLOR.panel); rect(x, y - 44, 3, 56, alerta ? [192, 70, 44] : COLOR.celeste);
      texto(k, x + 12, y, 9, { negrita: true, color: COLOR.secundario });
      texto(n, x + 12, y - 22, 18, { negrita: true, color: alerta ? [192, 70, 44] : COLOR.marino });
      texto(s, x + 12, y - 37, 9, { color: COLOR.secundario });
    });
  y -= 72;

  const tablaDe = (titulo, nota, cols, filas, vacio) => {
    espacio(60);
    texto(titulo, M, y, 13, { negrita: true, color: COLOR.marino }); y -= 15;
    for (const ln of partir(nota, 9, H.w - 2 * M)) { texto(ln, M, y, 9, { color: COLOR.secundario }); y -= 12; }
    y -= 6;
    const xs = []; let acc = M; for (const c of cols) { xs.push(acc); acc += c.w; }
    const enc = () => { rect(M, y - 6, H.w - 2 * M, 20, COLOR.panel); cols.forEach((c, i) => (c.num ? der(c.t, xs[i] + c.w - 5, y, 9, { negrita: true, color: COLOR.marino }) : texto(c.t, xs[i] + 5, y, 9, { negrita: true, color: COLOR.marino }))); y -= 20; };
    enc();
    if (!filas.length) { texto(vacio, M + 5, y, 10, { color: COLOR.secundario }); y -= 22; return; }
    for (const f of filas) {
      const celdas = cols.map((c) => (c.num ? [c.v(f)] : partir(c.v(f) ?? '', 9.5, c.w - 10, c.negrita)));
      const n = Math.max(...celdas.map((x) => x.length)); const alto = n * 12 + 8;
      if (espacio(alto + 4)) enc();
      celdas.forEach((ls, i) => ls.forEach((ln, j) => (cols[i].num ? der(ln, xs[i] + cols[i].w - 5, y - j * 12, 9.5, { negrita: true }) : texto(ln, xs[i] + 5, y - j * 12, 9.5, { negrita: cols[i].negrita, color: cols[i].color ?? COLOR.tinta }))));
      y -= alto - 8; linea(M, y - 4, H.w - M, y - 4); y -= 12;
    }
    y -= 8;
  };
  tablaDe(`Con cuenta completa (${N(t.completos)})`, 'Se pueden pagar en lote desde «Por pagar». Datos bancarios completos: documento confidencial.',
    [{ t: 'Beneficiario', w: 150, v: (f) => f.beneficiario, negrita: true }, { t: 'Concepto', w: 170, v: (f) => `${f.tipoNombre} · ${f.periodo}` },
      { t: 'Banco y tipo', w: 110, v: (f) => [f.banco, f.tipoCuenta].filter(Boolean).join(' · ') }, { t: 'Número de cuenta', w: 105, v: (f) => (f.numero ? String(f.numero) : '—'), negrita: true },
      { t: 'Titular y cédula/RNC', w: 140, v: (f) => [f.titular, f.identificacion].filter(Boolean).join(' · ') || '—' }, { t: 'Neto', w: 82.89, num: true, v: (f) => RD(f.neto) }],
    l.listos, 'No hay pagos con cuenta completa.');
  tablaDe(`Pendientes de cuenta (${N(t.pendientes)})`, 'No se pagan hasta que agreguen o completen su cuenta de banco. No se pierden: pasan al lote siguiente.',
    [{ t: 'Beneficiario', w: 190, v: (f) => f.beneficiario, negrita: true }, { t: 'Tipo', w: 120, v: (f) => f.tipoNombre }, { t: 'Concepto', w: 180, v: (f) => f.periodo },
      { t: 'Qué falta', w: 130, v: (f) => f.falta, color: [192, 70, 44] }, { t: 'Esperando', w: 60, v: (f) => (f.dias != null ? `${N(f.dias)} días` : '—') }, { t: 'Monto', w: 77.89, num: true, v: (f) => RD(f.neto) }],
    l.pendientes, 'Todos tienen su cuenta completa.');
  paginas.push(ops);

  const fechaGen = new Intl.DateTimeFormat('es-DO', { timeZone: 'America/Santo_Domingo', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(generado);
  paginas.forEach((p, i) => {
    p.push(`${rgb(COLOR.linea)} RG 0.6 w ${M} 40 m ${(H.w - M).toFixed(2)} 40 l S`);
    p.push(`BT /F1 8 Tf ${rgb(COLOR.secundario)} rg ${M} 27 Td ${pdfStr('Laboratorio FERSUAZ · Confidencial: solo para la dirección y finanzas')} Tj ET`);
    const d = `Generado el ${fechaGen} · Página ${i + 1} de ${paginas.length}`;
    p.push(`BT /F1 8 Tf ${rgb(COLOR.secundario)} rg ${(H.w - M - anchoTexto(d, 8)).toFixed(2)} 27 Td ${pdfStr(d)} Tj ET`);
  });
  return ensamblarPdf(paginas, { ancho: H.w, alto: H.h });
}
