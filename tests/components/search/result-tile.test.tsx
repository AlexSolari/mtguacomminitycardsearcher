import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { render } from '@testing-library/react';
import { ResultTile } from '@/components/search/result-tile';
import type { CardResult } from '@/shared/search-result';

useDom();

const fromChat = (): CardResult => ({
    shop: 'traders',
    name: 'Feed the Swarm',
    url: 'https://t.me/someone',
    image: null,
    price: null,
    usdPrice: 0.36,
    seller: {
        name: 'Someone',
        username: 'someone',
        list: 'https://www.mtggoldfish.com/deck/1',
        listTitle: null,
        updatedAt: 0,
        printing: 'SOA',
        fromChat: { chat: 'Trade chat', post: 'https://t.me/tradechat/42' }
    }
});

describe('ResultTile', () => {
    test("a chat list's tile opens the trader, and links the post on its own (ADR 0015)", () => {
        const view = render(
            <ResultTile
                link={fromChat()}
                best={false}
                card='Feed the Swarm'
                group='traders'
            />
        );

        expect(
            view
                .getByRole('link', { name: 'Feed the Swarm' })
                .getAttribute('href')
        ).toBe('https://t.me/someone');
        expect(
            view.getByRole('link', { name: 'з чату' }).getAttribute('href')
        ).toBe('https://t.me/tradechat/42');
        // neither link is inside the other
        expect(view.container.querySelector('a a')).toBeNull();
    });
});
