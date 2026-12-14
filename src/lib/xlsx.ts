// A one-sheet .xlsx writer: a header row (bold, frozen, with filters) and typed cells. Enough for the moderators'
// exports, without a spreadsheet library. Browser-only, pure.

import { zip } from '@/lib/zip';

export const XLSX_TYPE =
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// a date is ms since the epoch, shown as Kyiv's wall-clock time
export type XlsxCell = string | number | boolean | { date: number } | null;
export type XlsxColumn = {
    header: string;
    width: number; // in characters
    format?: 'date' | 'money';
};

// cellXfs in STYLES, by index
const HEADER = 1;
const FORMATS = { date: 2, money: 3 } as const;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd.mm.yyyy hh:mm"/><numFmt numFmtId="165" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

// XML text: escaped, without the control characters XML can't hold
export const escapeXml = (text: string) =>
    text
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

// A, B, … Z, AA, …
export function columnName(index: number) {
    let name = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26))
        name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
    return name;
}

const KYIV = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Kyiv',
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric'
});

// Excel's date serial (days since 1899-12-30) for Kyiv's wall-clock time at `ms`: Excel dates have no time zone
export function excelDate(ms: number) {
    const parts = KYIV.formatToParts(ms);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
        Number(parts.find((part) => part.type === type)!.value);
    const wall = Date.UTC(
        get('year'),
        get('month') - 1,
        get('day'),
        get('hour'),
        get('minute'),
        get('second')
    );
    return wall / 86_400_000 + 25_569;
}

function cell(ref: string, value: XlsxCell, style = 0) {
    const s = style ? ` s="${style}"` : '';
    if (value === null) return style ? `<c r="${ref}"${s}/>` : '';
    if (typeof value === 'number')
        return Number.isFinite(value)
            ? `<c r="${ref}"${s}><v>${value}</v></c>`
            : '';
    if (typeof value === 'boolean')
        return `<c r="${ref}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
    if (typeof value === 'object')
        return `<c r="${ref}"${s}><v>${excelDate(value.date)}</v></c>`;
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

// Sheet names: at most 31 characters, none of []:*?/\
const sheetName = (name: string) =>
    name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet1';

export function xlsx(
    name: string,
    columns: XlsxColumn[],
    rows: XlsxCell[][]
): Uint8Array {
    const lastColumn = columnName(Math.max(columns.length - 1, 0));
    const lastRow = rows.length + 1;
    const header = columns
        .map((col, i) => cell(`${columnName(i)}1`, col.header, HEADER))
        .join('');
    const body = rows
        .map((row, r) => {
            const cells = columns
                .map((col, i) =>
                    cell(
                        `${columnName(i)}${r + 2}`,
                        row[i] ?? null,
                        col.format ? FORMATS[col.format] : 0
                    )
                )
                .join('');
            return `<row r="${r + 2}">${cells}</row>`;
        })
        .join('');
    const cols = columns
        .map(
            (col, i) =>
                `<col min="${i + 1}" max="${i + 1}" width="${col.width}" customWidth="1"/>`
        )
        .join('');
    const title = sheetName(name);

    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols ? `<cols>${cols}</cols>` : ''}<sheetData><row r="1">${header}</row>${body}</sheetData><autoFilter ref="A1:${lastColumn}${lastRow}"/></worksheet>`;

    const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(title)}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${escapeXml(title.replace(/'/g, "''"))}'!$A$1:$${lastColumn}$${lastRow}</definedName></definedNames></workbook>`;

    const encoder = new TextEncoder();
    return zip(
        [
            ['[Content_Types].xml', CONTENT_TYPES],
            ['_rels/.rels', ROOT_RELS],
            ['xl/workbook.xml', workbook],
            ['xl/_rels/workbook.xml.rels', WORKBOOK_RELS],
            ['xl/styles.xml', STYLES],
            ['xl/worksheets/sheet1.xml', sheet]
        ].map(([name, text]) => ({ name: name!, data: encoder.encode(text) }))
    );
}
