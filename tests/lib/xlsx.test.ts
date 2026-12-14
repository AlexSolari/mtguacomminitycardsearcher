import { describe, expect, test } from 'bun:test';
import { columnName, escapeXml, excelDate, xlsx } from '@/lib/xlsx';
import { crc32, zip } from '@/lib/zip';
import { unzip } from './unzip';

describe('zip', () => {
    test('crc32 agrees with Bun', () => {
        for (const text of [
            '',
            'a',
            'Найпопулярніші карти',
            'x'.repeat(1000)
        ]) {
            const bytes = new TextEncoder().encode(text);
            expect(crc32(bytes)).toBe(Bun.hash.crc32(bytes));
        }
    });

    test('stores files a zip reader can list and read back, UTF-8 names too', () => {
        const encode = (t: string) => new TextEncoder().encode(t);
        const files = unzip(
            zip([
                { name: 'a.txt', data: encode('hello') },
                { name: 'теки/б.xml', data: encode('<б/>') },
                { name: 'empty', data: new Uint8Array() }
            ])
        );
        expect([...files]).toEqual([
            ['a.txt', 'hello'],
            ['теки/б.xml', '<б/>'],
            ['empty', '']
        ]);
    });
});

test('columnName counts like a spreadsheet', () => {
    expect([0, 7, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual([
        'A',
        'H',
        'Z',
        'AA',
        'AB',
        'AZ',
        'BA',
        'ZZ',
        'AAA'
    ]);
});

test('escapeXml escapes markup and drops characters XML cannot hold', () => {
    expect(escapeXml('<a href="x">&\u0001\tok</a>')).toBe(
        '&lt;a href=&quot;x&quot;&gt;&amp;\tok&lt;/a&gt;'
    );
});

test('excelDate is Kyiv wall-clock time, summer and winter', () => {
    // 1970-01-01 in Excel is 25569
    expect(excelDate(Date.UTC(2026, 11, 13, 22))).toBe(46370); // 00:00 on the 14th in Kyiv (UTC+2)
    expect(excelDate(Date.UTC(2026, 6, 1, 21))).toBe(46205); // 00:00 on 2 July (UTC+3)
});

describe('xlsx', () => {
    const book = () =>
        unzip(
            xlsx(
                "Pro: [test]'s sheet with a name over thirty-one characters",
                [
                    { header: 'Name', width: 20 },
                    { header: 'N', width: 5 },
                    { header: 'When', width: 15, format: 'date' },
                    { header: 'Price', width: 8, format: 'money' },
                    { header: 'Ok', width: 4 }
                ],
                [
                    [
                        ' A & B ',
                        3,
                        { date: Date.UTC(2026, 11, 13, 22) },
                        9.5,
                        true
                    ],
                    [null, Number.NaN, null, null, false]
                ]
            )
        );

    test('has the parts Excel needs', () => {
        expect([...book().keys()].sort()).toEqual([
            '[Content_Types].xml',
            '_rels/.rels',
            'xl/_rels/workbook.xml.rels',
            'xl/styles.xml',
            'xl/workbook.xml',
            'xl/worksheets/sheet1.xml'
        ]);
    });

    test("a sheet name loses what Excel refuses and stops at 31 characters, quoted in the filter's range", () => {
        const workbook = book().get('xl/workbook.xml')!;
        expect(workbook).toContain(
            '<sheet name="Pro   test \'s sheet with a name"'
        );
        expect(workbook).toContain(
            ">'Pro   test ''s sheet with a name'!$A$1:$E$3</definedName>"
        );
    });

    test('writes a bold header and typed, formatted cells, skipping empty ones', () => {
        const sheet = book().get('xl/worksheets/sheet1.xml')!;
        expect(sheet).toContain(
            '<row r="1"><c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Name</t></is></c>'
        );
        expect(sheet).toContain(
            '<row r="2"><c r="A2" t="inlineStr"><is><t xml:space="preserve"> A &amp; B </t></is></c><c r="B2"><v>3</v></c><c r="C2" s="2"><v>46370</v></c><c r="D2" s="3"><v>9.5</v></c><c r="E2" t="b"><v>1</v></c></row>'
        );
        expect(sheet).toContain(
            '<row r="3"><c r="C3" s="2"/><c r="D3" s="3"/><c r="E3" t="b"><v>0</v></c></row>'
        );
        expect(sheet).toContain(
            '<col min="3" max="3" width="15" customWidth="1"/>'
        );
        expect(sheet).toContain('state="frozen"');
        expect(sheet).toContain('<autoFilter ref="A1:E3"/>');
    });

    test('an empty sheet still has its header and a valid range', () => {
        const sheets = unzip(xlsx('', [{ header: 'A', width: 5 }], []));
        expect(sheets.get('xl/workbook.xml')).toContain('<sheet name="Sheet1"');
        expect(sheets.get('xl/worksheets/sheet1.xml')).toContain(
            '<autoFilter ref="A1:A1"/>'
        );
    });
});
