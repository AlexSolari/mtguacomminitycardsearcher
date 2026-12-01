import { describe, expect, test } from 'bun:test';
import { MwsinglesCardSearcher } from '@/server/shops/mwsingles/mwsingles-card-searcher';
import type { MwsinglesOffer } from '@/server/shops/mwsingles/mwsingles-parser';

const offer = (name: string): MwsinglesOffer => ({
    stock_id: name,
    card_id: 'c1',
    printing_id: 'p1',
    name,
    set_name: 'Foundations',
    collector_number: '1',
    finish: 'nonfoil',
    available_quantity: 1,
    price_minor: 2000,
    product_url: 'https://mwsingles.com/cards/c1?printing=p1&finish=nonfoil'
});

describe('MwsinglesCardSearcher', () => {
    test('reads the card from the inventory, by its name and full name', async () => {
        const asked: [string, string][] = [];
        const shop = new MwsinglesCardSearcher({
            find: (card, fullName) => {
                asked.push([card, fullName!]);
                return [offer('Fire // Ice')];
            }
        });
        const results = await shop.search('Fire', undefined, 'Fire // Ice');
        expect(asked).toEqual([['Fire', 'Fire // Ice']]);
        expect(results).toMatchObject([
            {
                shop: 'mwsingles',
                name: 'Fire // Ice — Foundations #1',
                price: 20
            }
        ]);
        await shop.search('Opt');
        expect(asked[1]).toEqual(['Opt', 'Opt']);
    });

    test("fails while there's no inventory", async () => {
        const shop = new MwsinglesCardSearcher({
            find: () => {
                throw new Error('inventory not loaded');
            }
        });
        await expect(shop.search('Opt')).rejects.toThrow(
            'inventory not loaded'
        );
    });
});
