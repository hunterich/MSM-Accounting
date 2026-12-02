import { describe, it, expect } from 'vitest';
import { autoMapColumns, applyMapping, parseSpreadsheet } from '../migrationImport';
import { validateRows } from '../../../lib/migration/schemas';

describe('autoMapColumns', () => {
  it('matches headers to fields by alias, case/space-insensitive', () => {
    const map = autoMapColumns(['Kode Akun', 'Nama', 'Tipe', 'Induk'], 'accounts');
    expect(map.code).toBe('Kode Akun');
    expect(map.name).toBe('Nama');
    expect(map.type).toBe('Tipe');
    expect(map.parentCode).toBe('Induk');
  });
  it('leaves unmatched target fields null', () => {
    const map = autoMapColumns(['Foo', 'Bar'], 'customers');
    expect(map.name).toBeNull();
  });
  it('maps the field names used by downloaded templates', () => {
    expect(autoMapColumns(['accountCode', 'debit', 'credit'], 'opening-journal').accountCode).toBe('accountCode');
    expect(autoMapColumns(['customerName', 'issueDate', 'amount'], 'opening-invoices')).toMatchObject({
      customerName: 'customerName', issueDate: 'issueDate', amount: 'amount',
    });
  });
});

describe('applyMapping', () => {
  it('builds object rows, coercing Indonesian numbers', () => {
    const out = applyMapping(
      [['1-1200', '10.000.000', '0']],
      ['Account Code', 'Debit', 'Credit'],
      { accountCode: 'Account Code', debit: 'Debit', credit: 'Credit' },
      'opening-journal',
    );
    expect(out[0]).toMatchObject({ accountCode: '1-1200', debit: 10000000, credit: 0 });
  });
  it('formats date fields to YYYY-MM-DD and coerces amount', () => {
    const out = applyMapping(
      [['PT Andi', '2025-12-01', '5.000.000']],
      ['Customer', 'Date', 'Amount'],
      { customerName: 'Customer', issueDate: 'Date', amount: 'Amount' },
      'opening-invoices',
    );
    expect(out[0].issueDate).toBe('2025-12-01');
    expect(out[0].amount).toBe(5000000);
  });
  it('skips fully-empty rows', () => {
    const out = applyMapping(
      [['', '', ''], ['PT B', '2025-01-01', '100']],
      ['Customer', 'Date', 'Amount'],
      { customerName: 'Customer', issueDate: 'Date', amount: 'Amount' },
      'opening-invoices',
    );
    expect(out).toHaveLength(1);
  });
  it('preserves numeric spreadsheet cells and rejects malformed amounts for server validation', () => {
    const out = applyMapping(
      [['A', '1.234,56'], ['B', 12.5], ['C', 'oops'], ['D', '12abc'], ['E', '1.2.3']],
      ['Account Code', 'Debit'], { accountCode: 'Account Code', debit: 'Debit' }, 'opening-journal',
    );
    expect(out.map(row => row.debit)).toEqual([1234.56, 12.5, 'Invalid number: oops', 'Invalid number: 12abc', 'Invalid number: 1.2.3']);
    const validated = validateRows('opening-journal', out);
    expect(validated.valid).toHaveLength(2);
    expect(validated.errors.map(error => error.row)).toEqual([4, 5, 6]);
  });
  it('rejects a blank required opening amount but permits blank optional debits', () => {
    const invoices = applyMapping([['PT A', '2026-01-01', '']], ['Customer', 'Date', 'Amount'],
      { customerName: 'Customer', issueDate: 'Date', amount: 'Amount' }, 'opening-invoices');
    expect(validateRows('opening-invoices', invoices).errors).toHaveLength(1);
    const journals = applyMapping([['1110', '']], ['Account', 'Debit'],
      { accountCode: 'Account', debit: 'Debit' }, 'opening-journal');
    expect(validateRows('opening-journal', journals).valid).toHaveLength(1);
  });
});

describe('parseSpreadsheet', () => {
  it('parses a CSV File into headers + rows', async () => {
    const csv = 'Name,Email\nPT Andi,a@x.com\nPT Budi,b@y.com\n';
    const file = new File([csv], 'customers.csv', { type: 'text/csv' });
    const { headers, rows } = await parseSpreadsheet(file);
    expect(headers).toEqual(['Name', 'Email']);
    expect(rows).toHaveLength(2);
    expect(rows[0][0]).toBe('PT Andi');
  });
});
