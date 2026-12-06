import * as XLSX from 'xlsx';

/**
 * Download an Excel (.xlsx) template for any Master entity.
 */
export function downloadMasterExcelTemplate({
  fileName,
  sheetName = 'Template',
  columns = [],
  sampleRows = [],
  instructions = [],
}) {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Data template with headers + sample rows
  const headers = columns.map((c) => c.header);
  const aoa = [headers];
  sampleRows.forEach((row) => {
    aoa.push(columns.map((c) => (row[c.key] !== undefined ? row[c.key] : '')));
  });

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = columns.map((c) => ({
    wch: Math.max((c.header || '').length + 6, c.width || 22),
  }));
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));

  // Sheet 2: Instructions & column definitions
  if (columns.length > 0 || instructions.length > 0) {
    const infoRows = [
      ['Column', 'Required', 'Description'],
      ...columns.map((c) => [
        c.header,
        c.required ? 'Yes' : 'No',
        c.description || '',
      ]),
    ];
    if (instructions.length > 0) {
      infoRows.push(['', '', '']);
      infoRows.push(['Notes', '', '']);
      instructions.forEach((line, idx) => {
        infoRows.push([`${idx + 1}`, '', line]);
      });
    }
    const wsInfo = XLSX.utils.aoa_to_sheet(infoRows);
    wsInfo['!cols'] = [{ wch: 24 }, { wch: 12 }, { wch: 64 }];
    XLSX.utils.book_append_sheet(wb, wsInfo, 'Instructions');
  }

  const outName = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  XLSX.writeFile(wb, outName);
}

/**
 * Parse an uploaded Excel (.xlsx/.xls) or CSV file into normalized row objects
 * using a column mapping configuration.
 */
export async function parseMasterExcelFile(file, columns = []) {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('The uploaded workbook has no sheets.');
  }

  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
  if (!rawRows || rawRows.length === 0) {
    throw new Error('No data rows found in the first sheet.');
  }

  // Normalize headers case-insensitively (ignoring spaces/underscores)
  const normKey = (k) => String(k || '').trim().toLowerCase().replace(/[\s_-]+/g, '');

  const normalizedRows = rawRows
    .map((raw) => {
      const lookup = {};
      Object.keys(raw).forEach((k) => {
        lookup[normKey(k)] = raw[k];
      });

      const obj = {};
      columns.forEach((col) => {
        const candidates = [col.header, col.key, ...(col.aliases || [])].map(normKey);
        let val = '';
        for (const c of candidates) {
          if (lookup[c] !== undefined) {
            val = lookup[c];
            break;
          }
        }
        if (col.type === 'boolean') {
          if (val === '' || val === null || val === undefined) {
            obj[col.key] = col.defaultValue !== undefined ? col.defaultValue : true;
          } else {
            const s = String(val).trim().toLowerCase();
            obj[col.key] = s === 'true' || s === '1' || s === 'yes' || s === 'active';
          }
        } else if (col.type === 'int') {
          const parsed = parseInt(String(val).trim(), 10);
          obj[col.key] = Number.isNaN(parsed) ? null : parsed;
        } else if (col.type === 'decimal') {
          const parsed = parseFloat(String(val).trim());
          obj[col.key] = Number.isNaN(parsed) ? null : parsed;
        } else {
          obj[col.key] = val !== null && val !== undefined ? String(val).trim() : '';
        }
      });
      return obj;
    })
    .filter((row) =>
      columns.some((col) => {
        const v = row[col.key];
        return col.type !== 'boolean' && v !== '' && v !== null && v !== undefined;
      })
    );

  if (normalizedRows.length === 0) {
    throw new Error('No valid non-empty rows found in the uploaded file.');
  }

  return normalizedRows;
}
