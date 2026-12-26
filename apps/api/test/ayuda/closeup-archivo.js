// Ayuda para pruebas: reporte de Close-Up de Ejemplo (no es una prueba).
import { libroXlsx } from '../../src/xlsx.js';

// Archivo con la forma del reporte de Close-Up, partido en dos hojas (cada una repite el encabezado). Datos de Ejemplo.
export const cab = (geo = 'R.DOMINICANA') => [
  ['Edicion: 11/2026'], ['Linea: Todas'], ['Mercados: M UNO - M DOS'], ['Periodos: TAM 11/26 - TAM10/26 - '], [`Geografia: ${geo}`], ['Especialidades: TOTAL'], ['Sin filtros avanzados'],
  ['Medico', '', '', '', '', 'Mercado', 'TAM 11/26', '', 'TAM10/26', '', 'Medico Unico ', 'Domicilio'],
  ['Nombre ', 'Matricula ', 'Esp1 ', 'Esp2 ', 'Representantes ', '', 'Categ', '%MS', 'Categ', '%MS', '', 'Domicilio', 'Cod.Postal', 'Localidad ', 'Region'],
];
export const f = (nombre, mat, esp, merc, cat, pct, unico, dom, loc) => [nombre, mat, esp, '', '', merc, cat, pct, cat, pct, unico, dom, '', loc, 'NORTE'];
export function archivo(geo) {
  const CAB = cab(geo);
  const h1 = [...CAB,
    f('CL EJEMPLO COROMINAS', 70007, 'INS', 'M UNO', 1, 0.62, 1001, 'AV EJEMPLO 1', 'SANTIAGO'),
    f('CL EJEMPLO COROMINAS', 70007, 'INS', 'M DOS', '-', '-', 1001, 'AV EJEMPLO 1', 'SANTIAGO'),
    f('EJEMPLO PEREZ ANA', '0000000502-21', 'M.G', 'M UNO', 2, 0.30, 2001, 'AV EJEMPLO 1', 'SANTIAGO'),
    f('EJEMPLO PEREZ ANA', '0000000502-21', 'M.G', 'M DOS', 4, 0.05, 2001, 'AV EJEMPLO 1', 'SANTIAGO')];
  const h2 = [...CAB,
    f('EJEMPLO PEREZ ANA', '0000000502-21', 'M.G', 'M UNO', 1, 0.20, 2002, 'CALLE EJEMPLO 9', 'SANTIAGO'),
    f('EJEMPLO PEREZ ANA', '0000000502-21', 'M.G', 'M DOS', '-', '-', 2002, 'CALLE EJEMPLO 9', 'SANTIAGO'),
    f('GOMEZ EJEMPLO LUIS', '0000000099-20', 'PED', 'M UNO', 3, 0.01, 3001, 'CALLE EJEMPLO 2', 'SANTO DOMINGO'),
    f('SIN RECETAS EJEMPLO', '0000000777-11', 'PED', 'M UNO', '-', '-', 4001, '', 'SANTO DOMINGO'),
    f('ROSA EJEMPLO MARTE', '0000000123-45', 'PED', 'M UNO', 5, 0.002, 5001, '', 'SANTO DOMINGO'),
    f('MARIA EJEMPLO CRUZ', '0', 'ODO', 'M UNO', 2, 0.04, 6001, 'CALLE EJEMPLO 3', 'SANTO DOMINGO'),
    f('MARIA EJEMPLO CRUZ', '0', 'ODO', 'M UNO', 3, 0.01, 6002, 'CALLE EJEMPLO 4', 'SANTO DOMINGO')];
  const hoja = (n, filas) => ({ nombre: n, columnas: [{ titulo: 'Medicos Prescriptores por Mercado - Analisis por Productos' }], filas });
  return libroXlsx([hoja('Hoja 1', h1), hoja('Hoja 2', h2)]);
}

