import * as XLSX from 'xlsx';
import { filterMFloatRows, readMFloatImportFile } from './MFloatTableTools';

describe('M-Float table tools', () => {
  test('filters searchable fields, including nested rule data', () => {
    const rows = [
      { name: 'West agents', rules: { location: 'Nairobi' } },
      { name: 'Coast agents', rules: { location: 'Mombasa' } },
    ];

    expect(filterMFloatRows(rows, 'nairobi')).toEqual([rows[0]]);
    expect(filterMFloatRows(rows, '')).toEqual(rows);
  });

  test('reads and normalizes spreadsheet headers for import', async () => {
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Full Name', 'Phone Number'],
      ['Amina Example', '0712345678'],
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Customers');
    const fileBuffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });

    await expect(readMFloatImportFile({
      name: 'customers.xlsx',
      arrayBuffer: async () => fileBuffer,
    })).resolves.toEqual([
      { full_name: 'Amina Example', phone_number: '0712345678' },
    ]);
  });

  test('reads CSV files and rejects unsupported file types', async () => {
    const worksheet = XLSX.utils.aoa_to_sheet([
      ['Full Name', 'Phone Number'],
      ['Amina Example', '0712345678'],
    ]);
    const csvBuffer = XLSX.write(
      { Sheets: { Customers: worksheet }, SheetNames: ['Customers'] },
      { type: 'array', bookType: 'csv' },
    );

    await expect(readMFloatImportFile({
      name: 'customers.csv',
      arrayBuffer: async () => csvBuffer,
    })).resolves.toEqual([
      { full_name: 'Amina Example', phone_number: '0712345678' },
    ]);

    await expect(readMFloatImportFile({
      name: 'customers.txt',
      arrayBuffer: async () => new ArrayBuffer(0),
    })).rejects.toThrow('Choose a CSV, XLS, or XLSX spreadsheet.');
  });
});
