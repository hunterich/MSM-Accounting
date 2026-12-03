import * as XLSX from 'xlsx';
import { printFilename } from './printFilename';

type Cell = string | number | undefined;

const readCell = (element: HTMLElement): Cell => {
    const text = element.innerText.trim();
    const rawNumber = element.dataset.printNumber;
    if (rawNumber !== undefined && rawNumber !== '' && Number.isFinite(Number(rawNumber))) {
        return Number(rawNumber);
    }
    // Report amounts use formatIDR. Leave other unmarked values as text so
    // Excel preserves identifiers, including leading zeroes.
    const rupiah = /^(-?)Rp\s*(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})$/.exec(text);
    return rupiah ? Number(`${rupiah[1]}${rupiah[2].replace(/\./g, '')}.${rupiah[3]}`) : text || undefined;
};

export function buildPrintWorkbook(content: HTMLElement): XLSX.WorkBook {
    const rows: Cell[][] = [];
    const appendTable = (table: HTMLTableElement) => {
        rows.push([]);
        for (const row of table.rows) {
            if (row.hidden || row.classList.contains('print:hidden')) continue;
            const cells: Cell[] = [];
            const nestedTables: HTMLTableElement[] = [];
            for (const cell of row.cells) {
                const nested = Array.from(cell.querySelectorAll('table'));
                nestedTables.push(...nested);
                cells.push(nested.length ? undefined : readCell(cell));
                cells.length += cell.colSpan - 1;
            }
            if (cells.some((cell) => cell !== undefined)) rows.push(cells);
            nestedTables.forEach(appendTable);
        }
        rows.push([]);
    };

    const appendContent = (element: HTMLElement) => {
        if (element.hidden || element.classList.contains('print:hidden')) return;
        if (element instanceof HTMLTableElement) {
            appendTable(element);
        } else if (element.hasAttribute('data-print-row')) {
            rows.push(Array.from(element.children, (child) => readCell(child as HTMLElement)));
        } else if (element.querySelector('div, section, article, header, footer, h1, h2, h3, p, table, [data-print-row]')) {
            for (const child of element.childNodes) {
                if (child instanceof HTMLElement) appendContent(child);
                else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) rows.push([child.textContent.trim()]);
            }
        } else {
            const value = readCell(element);
            if (value !== undefined) rows.push([value]);
        }
    };
    appendContent(content);

    const workbook = XLSX.utils.book_new();
    // BIFF8 allows 65,536 rows per sheet.
    const maxRows = 65_536;
    for (let start = 0; start < Math.max(rows.length, 1); start += maxRows) {
        const page = rows.slice(start, start + maxRows);
        const sheet = XLSX.utils.aoa_to_sheet(page);
        const columnWidths: number[] = [];
        for (const row of page) {
            row.forEach((value, column) => {
                if (value !== undefined) {
                    columnWidths[column] = Math.min(45, Math.max(columnWidths[column] ?? 12, String(value).length + 2));
                }
            });
        }
        sheet['!cols'] = Array.from(columnWidths, (width) => ({ wch: width ?? 12 }));
        XLSX.utils.book_append_sheet(workbook, sheet, start === 0 ? 'Document' : `Document ${start / maxRows + 1}`);
    }
    return workbook;
}

export function downloadPrintXls(content: HTMLElement, title: string): void {
    XLSX.writeFile(buildPrintWorkbook(content), printFilename(title, 'xls'), { bookType: 'biff8' });
}
