import writeXlsxFile from 'write-excel-file/browser';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ReporteOperativoRow {
  seccion: string;
  casilla: string;
  rg: string;
  nombre: string;
  tipo: string;
  celular: string;
  correo: string;
  ubicacion: string;
}

export interface ReporteExportMeta {
  title: string;
  filenameBase: string;
  includeRgColumn: boolean;
}

export async function exportReporteToExcel(
  rows: ReporteOperativoRow[],
  meta: ReporteExportMeta
): Promise<void> {
  const headers = [
    'Sección',
    'Casilla',
    ...(meta.includeRgColumn ? ['RG'] : []),
    'Nombre del Representante',
    'Tipo',
    'Celular',
    'Correo Electrónico',
    'Ubicación de Casilla',
  ];

  const headerRow = headers.map(h => ({
    value: h,
    fontWeight: 'bold' as const,
    backgroundColor: '#0A3D91',
    color: '#FFFFFF',
  }));

  const dataRows = rows.map(r => {
    const cells: any[] = [
      { value: r.seccion || '', type: String },
      { value: r.casilla || '', type: String },
    ];
    if (meta.includeRgColumn) {
      cells.push({ value: r.rg || '', type: String });
    }
    cells.push(
      { value: r.nombre || '', type: String },
      { value: r.tipo || '', type: String },
      { value: r.celular || '', type: String },
      { value: r.correo || '', type: String },
      { value: r.ubicacion || '', type: String }
    );
    return cells;
  });

  const columns = [
    { width: 10 },
    { width: 14 },
    ...(meta.includeRgColumn ? [{ width: 28 }] : []),
    { width: 32 },
    { width: 16 },
    { width: 15 },
    { width: 26 },
    { width: 48 },
  ];

  await writeXlsxFile([headerRow, ...dataRows], {
    columns,
    sheet: 'Listado Operativo',
    fileName: `${meta.filenameBase}.xlsx`,
  });
}

export function exportReporteToPdf(
  rows: ReporteOperativoRow[],
  meta: ReporteExportMeta
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('CONTROL DE ESTRUCTURA ELECTORAL 2026', 32, 30);

  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(meta.title, 32, 48);

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${new Date().toLocaleDateString('es-MX')} · ${rows.length} registro(s)`,
    pageWidth - 32,
    48,
    { align: 'right' }
  );

  const head = [
    [
      'Sección',
      'Casilla',
      ...(meta.includeRgColumn ? ['RG'] : []),
      'Nombre del Representante',
      'Tipo',
      'Celular',
      'Correo Electrónico',
      'Ubicación de Casilla',
    ],
  ];

  const body = rows.map(r => [
    r.seccion || '—',
    r.casilla || 'N/A',
    ...(meta.includeRgColumn ? [r.rg || 'Sin asignar'] : []),
    r.nombre || '',
    r.tipo || '',
    r.celular || '—',
    r.correo || '—',
    r.ubicacion || '—',
  ]);

  autoTable(doc, {
    startY: 62,
    head,
    body,
    theme: 'grid',
    margin: { left: 32, right: 32, bottom: 32 },
    styles: { fontSize: 7.5, cellPadding: 4, overflow: 'linebreak' },
    headStyles: { fillColor: [10, 61, 145], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: meta.includeRgColumn
      ? {
          0: { cellWidth: 42 },
          1: { cellWidth: 52 },
          2: { cellWidth: 105 },
          3: { cellWidth: 120 },
          4: { cellWidth: 58 },
          5: { cellWidth: 62 },
          6: { cellWidth: 95 },
          7: { cellWidth: 'auto' },
        }
      : {
          0: { cellWidth: 45 },
          1: { cellWidth: 55 },
          2: { cellWidth: 140 },
          3: { cellWidth: 65 },
          4: { cellWidth: 68 },
          5: { cellWidth: 110 },
          6: { cellWidth: 'auto' },
        },
  });

  doc.save(`${meta.filenameBase}.pdf`);
}
