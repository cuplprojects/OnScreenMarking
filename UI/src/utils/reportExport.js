import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';

/**
 * Exports tabular data to an Excel (.xlsx) file.
 */
export function exportReportToExcel(headers, rows, filename) {
  const safeName = String(filename || 'Report').replace(/[^a-zA-Z0-9_-]/g, '_');
  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  worksheet['!cols'] = headers.map((h, colIdx) => {
    const maxLen = Math.max(
      String(h || '').length,
      ...rows.map((r) => String(r[colIdx] ?? '').length)
    );
    return { wch: Math.min(Math.max(maxLen + 3, 10), 42) };
  });

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Report');
  const wbout = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([wbout], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeName}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Exports tabular data to a formatted landscape PDF (.pdf) file.
 */
export function exportReportToPdf(title, headers, rows, filename) {
  const safeName = String(filename || 'Report').replace(/[^a-zA-Z0-9_-]/g, '_');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 28;
  const usableWidth = pageWidth - marginX * 2;
  const colCount = Math.max(headers.length, 1);
  const colWidth = usableWidth / colCount;
  const lineHeight = 10;

  const drawHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(17, 24, 39);
    doc.text(title || 'Report', marginX, 32);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(107, 114, 128);
    doc.text(`Generated on ${new Date().toLocaleString()}`, marginX, 46);

    const headerY = 58;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    const wrappedHeaders = headers.map((h) => doc.splitTextToSize(String(h || ''), colWidth - 8));
    const maxHeaderLines = Math.max(1, ...wrappedHeaders.map((lines) => lines.length));
    const headerHeight = Math.max(20, maxHeaderLines * lineHeight + 8);

    doc.setFillColor(15, 118, 110); // teal-700
    doc.rect(marginX, headerY, usableWidth, headerHeight, 'F');
    doc.setTextColor(255, 255, 255);

    wrappedHeaders.forEach((lines, i) => {
      lines.forEach((line, lineIdx) => {
        doc.text(line, marginX + i * colWidth + 4, headerY + 12 + lineIdx * lineHeight);
      });
    });

    return headerY + headerHeight;
  };

  let y = drawHeader();

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  rows.forEach((row, rowIdx) => {
    const wrappedCells = headers.map((_, colIdx) =>
      doc.splitTextToSize(String(row[colIdx] ?? ''), colWidth - 8)
    );
    const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
    const rowHeight = Math.max(20, maxLines * lineHeight + 8);

    if (y + rowHeight > pageHeight - 28) {
      doc.addPage();
      y = drawHeader();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }

    if (rowIdx % 2 === 1) {
      doc.setFillColor(249, 250, 251);
      doc.rect(marginX, y, usableWidth, rowHeight, 'F');
    }

    doc.setDrawColor(229, 231, 235);
    doc.line(marginX, y + rowHeight, marginX + usableWidth, y + rowHeight);
    doc.setTextColor(31, 41, 55);

    wrappedCells.forEach((lines, colIdx) => {
      lines.forEach((line, lineIdx) => {
        doc.text(line, marginX + colIdx * colWidth + 4, y + 12 + lineIdx * lineHeight);
      });
    });

    y += rowHeight;
  });

  doc.save(`${safeName}.pdf`);
}
