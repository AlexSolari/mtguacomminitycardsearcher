import { describe, expect, test } from 'bun:test';
import { growth, nextSort, sortStats, statsXlsx } from '@/lib/stats-table';
import type { CardStat } from '@/shared/stats';
import { unzip } from './unzip';

const stat = (card: string, s: Partial<CardStat> = {}): CardStat => ({
    card,
    searches: 1,
    clicks: 0,
    lastAt: Date.UTC(2026, 11, 13),
    shops: 0,
    traders: false,
    failed: false,
    minPrice: null,
    ...s
});

const names = (rows: CardStat[]) => rows.map((r) => r.card);

describe('nextSort', () => {
    test('a new column starts A→Я for names and largest first for figures', () => {
        expect(nextSort(null, 'card')).toEqual({ key: 'card', desc: false });
        expect(nextSort(null, 'searches')).toEqual({
            key: 'searches',
            desc: true
        });
        expect(nextSort({ key: 'card', desc: true }, 'lastAt')).toEqual({
            key: 'lastAt',
            desc: true
        });
    });

    test('the same column flips', () => {
        expect(nextSort({ key: 'clicks', desc: true }, 'clicks')).toEqual({
            key: 'clicks',
            desc: false
        });
    });
});

describe('sortStats', () => {
    const rows = [
        stat('Sol Ring', { searches: 7, clicks: 1, lastAt: 3 }),
        stat('ætherize', { searches: 3, clicks: 4, lastAt: 1 }),
        stat('Daze', { searches: 3, clicks: 2, lastAt: 2 })
    ];

    test('null keeps the server order', () => {
        expect(sortStats(rows, null)).toBe(rows);
    });

    test('sorts names ignoring case, and figures both ways', () => {
        expect(names(sortStats(rows, { key: 'card', desc: false }))).toEqual([
            'ætherize',
            'Daze',
            'Sol Ring'
        ]);
        expect(names(sortStats(rows, { key: 'clicks', desc: true }))).toEqual([
            'ætherize',
            'Daze',
            'Sol Ring'
        ]);
        expect(names(sortStats(rows, { key: 'lastAt', desc: false }))).toEqual([
            'ætherize',
            'Daze',
            'Sol Ring'
        ]);
    });

    test('ties keep the server order, whichever way', () => {
        for (const desc of [true, false])
            expect(
                names(sortStats(rows, { key: 'searches', desc })).filter(
                    (n) => n !== 'Sol Ring'
                )
            ).toEqual(['ætherize', 'Daze']);
    });

    test('does not change the rows it is given', () => {
        const copy = [...rows];
        sortStats(rows, { key: 'card', desc: true });
        expect(rows).toEqual(copy);
    });

    test('stock: more shops, then the cheaper price, then traders', () => {
        const stock = [
            stat('none'),
            stat('traders', { traders: true }),
            stat('one, no price', { shops: 1 }),
            stat('one, 50', { shops: 1, minPrice: 50 }),
            stat('one, 20', { shops: 1, minPrice: 20 }),
            stat('three', { shops: 3, minPrice: 90 })
        ];
        expect(names(sortStats(stock, { key: 'stock', desc: true }))).toEqual([
            'three',
            'one, 20',
            'one, 50',
            'one, no price',
            'traders',
            'none'
        ]);
    });
});

test('growth is the searches gained, all of them for a new card; sorting by it breaks ties by searches', () => {
    const rows = [
        stat('Opt', { searches: 6, previous: 4 }),
        stat('Daze', { searches: 3, previous: 0 }),
        stat('Sol Ring', { searches: 5, previous: 1 }),
        stat('Ponder', { searches: 2 })
    ];
    expect(rows.map(growth)).toEqual([2, 3, 4, 2]);
    expect(names(sortStats(rows, nextSort(null, 'growth')))).toEqual([
        'Sol Ring',
        'Daze',
        'Opt',
        'Ponder'
    ]);
});

describe('statsXlsx', () => {
    test("trend adds the earlier period's searches after the searches", () => {
        const sheet = unzip(
            statsXlsx(
                'Набирають популярності',
                [stat('Daze', { searches: 5, previous: 2 }), stat('Opt')],
                true
            )
        ).get('xl/worksheets/sheet1.xml')!;
        expect(sheet).toContain(
            '<c r="C1" s="1" t="inlineStr"><is><t xml:space="preserve">Пошуки в попередньому періоді</t></is></c>'
        );
        expect(sheet).toContain('<c r="B2"><v>5</v></c><c r="C2"><v>2</v></c>');
        expect(sheet).toContain('<c r="C3"><v>0</v></c>');
        expect(sheet).toContain('<autoFilter ref="A1:I3"/>');
    });

    test('a sheet named after the table, a header row, then a row per card in the given order', () => {
        const sheets = unzip(
            statsXlsx('Найпопулярніші карти', [
                stat('Sol Ring', {
                    searches: 7,
                    clicks: 5,
                    shops: 4,
                    minPrice: 95.5,
                    lastAt: Date.UTC(2026, 11, 13, 10, 30)
                }),
                stat('Daze', { traders: true, failed: true })
            ])
        );
        expect(sheets.get('xl/workbook.xml')).toContain(
            '<sheet name="Найпопулярніші карти"'
        );
        const sheet = sheets.get('xl/worksheets/sheet1.xml')!;
        expect(sheet).toContain('<t xml:space="preserve">Від, ₴</t>');
        // Kyiv is UTC+2 in December: 12:30
        expect(sheet).toContain(
            '<row r="2"><c r="A2" t="inlineStr"><is><t xml:space="preserve">Sol Ring</t></is></c><c r="B2"><v>7</v></c><c r="C2"><v>5</v></c><c r="D2" s="2"><v>46369.52083333333</v></c><c r="E2"><v>4</v></c><c r="F2" s="3"><v>95.5</v></c><c r="G2" t="b"><v>0</v></c><c r="H2" t="b"><v>1</v></c></row>'
        );
        expect(sheet).toContain(
            '<c r="F3" s="3"/><c r="G3" t="b"><v>1</v></c><c r="H3" t="b"><v>0</v></c></row>'
        );
        expect(sheet).toContain('<autoFilter ref="A1:H3"/>');
    });
});
