import React, { useRef, useState } from 'react';
import * as XLSX from 'xlsx';

const spreadsheetValue = (row, column) => {
  const value = column.value ? column.value(row) : row[column.key];
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
};

const escapeSpreadsheetFormula = (value) => (
  typeof value === 'string' && /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value
);

export const filterMFloatRows = (rows, query) => {
  const normalizedQuery = String(query || '').trim().toLocaleLowerCase();
  if (!normalizedQuery) return rows;
  return rows.filter((row) => Object.values(row).some((value) => {
    const searchableValue = value && typeof value === 'object'
      ? JSON.stringify(value)
      : String(value ?? '');
    return searchableValue.toLocaleLowerCase().includes(normalizedQuery);
  }));
};

export const readMFloatImportFile = async (file) => {
  const extension = String(file.name || '').toLocaleLowerCase().split('.').pop();
  if (!['csv', 'xls', 'xlsx'].includes(extension)) {
    throw new Error('Choose a CSV, XLS, or XLSX spreadsheet.');
  }
  const workbook = XLSX.read(await file.arrayBuffer(), {
    type: 'array',
    cellDates: false,
  });
  const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!firstSheet) throw new Error('The selected file does not contain a worksheet.');
  const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '', raw: false, blankrows: false });
  return rows.map((row) => Object.fromEntries(
    Object.entries(row).map(([header, value]) => [
      header.trim().toLocaleLowerCase().replace(/[\s-]+/g, '_'),
      value,
    ]),
  ));
};

const downloadRows = (rows, columns, filename, format) => {
  const headers = columns.map((column) => column.label);
  const values = rows.map((row) => columns.map((column) => (
    escapeSpreadsheetFormula(spreadsheetValue(row, column))
  )));
  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...values]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'M-Float');
  if (format === 'xlsx') {
    XLSX.writeFile(workbook, `${filename}.xlsx`);
    return;
  }
  const csv = XLSX.utils.sheet_to_csv(worksheet);
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

export default function MFloatTableTools({
  tableName,
  rows,
  columns,
  searchValue,
  onSearch,
  getExportRows,
  importConfig,
  onImportRows,
  onError,
  extraActions,
}) {
  const fileInput = useRef(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);

  const exportRows = async (format) => {
    setExporting(true);
    try {
      const sourceRows = getExportRows ? await getExportRows() : rows;
      const filteredRows = filterMFloatRows(sourceRows, searchValue);
      downloadRows(filteredRows, columns, tableName.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-'), format);
    } catch (error) {
      onError(error);
    } finally {
      setExporting(false);
    }
  };

  const importFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const parsedRows = await readMFloatImportFile(file);
      if (parsedRows.length === 0) throw new Error('The selected file has no data rows.');
      if (!window.confirm(`Import ${parsedRows.length} ${tableName.toLocaleLowerCase()} from "${file.name}"?`)) return;
      await onImportRows(parsedRows);
    } catch (error) {
      onError(error);
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = () => {
    downloadRows([importConfig.templateRow], importConfig.templateColumns, `${tableName.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-')}-template`, 'csv');
  };

  return (
    <div className="mfloat-table-tools">
      <label className="mfloat-table-search">
        <span>Filter {tableName.toLocaleLowerCase()}</span>
        <input
          type="search"
          value={searchValue}
          onChange={(event) => onSearch(event.target.value)}
          placeholder="Search visible fields"
        />
      </label>
      <div className="mfloat-table-tool-actions">
        {extraActions}
        <button type="button" className="leave-secondary-button" onClick={() => exportRows('xlsx')} disabled={exporting || importing}>
          {exporting ? 'Preparing…' : 'Export Excel'}
        </button>
        <button type="button" className="leave-secondary-button" onClick={() => exportRows('csv')} disabled={exporting || importing}>
          Export CSV
        </button>
        {importConfig && (
          <>
            <button type="button" className="leave-secondary-button" onClick={downloadTemplate} disabled={exporting || importing}>Download template</button>
            <label className={`leave-primary-button mfloat-import-button${importing ? ' is-disabled' : ''}`}>
              {importing ? 'Importing…' : 'Import Excel / CSV'}
              <input
                ref={fileInput}
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={importFile}
                disabled={importing || exporting}
              />
            </label>
          </>
        )}
      </div>
    </div>
  );
}
