import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { Moderation } from '@/components/lists/moderation';
import type { ModeratedChannel } from '@/shared/account';
import { fakeFetch, json, type FetchCall } from '../../fake-fetch';

useDom();
const fetches = fakeFetch();

const channel = (over: Partial<ModeratedChannel> = {}): ModeratedChannel => ({
    username: 'mtg_tradepost',
    title: 'MTG Tradepost',
    status: 'pending',
    firstSeenAt: 1_797_000_000_000,
    reviewedAt: null,
    offers: 5,
    unclearCount: 1,
    unclear: [
        {
            post: 'https://t.me/mtg_tradepost/3418',
            caption: '2x A\n3x B\n300 грн за все',
            reason: 'mixed-lot',
            postedAt: 1_797_000_001_000
        }
    ],
    ...over
});

function server(channels: ModeratedChannel[]) {
    fetches.respond(({ method, url }: FetchCall) => {
        const { pathname } = new URL(url, 'http://localhost');
        if (method === 'GET' && pathname === '/api/admin/channels')
            return json(channels);
        if (method === 'POST') return new Response(null, { status: 204 });
        return new Response(null, { status: 404 });
    });
}

const open = async () => {
    history.replaceState(null, '', '/admin?tab=channels');
    const view = render(<Moderation />);
    await view.findByText('MTG Tradepost');
    return view;
};

describe('the channels tab', () => {
    test('shows each channel with what it offers, and its unclear posts, look-only', async () => {
        server([channel()]);
        const view = await open();
        expect(
            view
                .getAllByRole('button', { pressed: true })
                .map((b) => b.textContent)
        ).toEqual(['Канали']);
        expect(view.getByText(/на перевірці/)).toBeTruthy();
        expect(view.getByText(/5 пропозицій/)).toBeTruthy();
        expect(view.getByText(/1 допис/)).toBeTruthy();
        expect(
            view.getByText('лот із різних карт, ціна одна', { exact: false })
        ).toBeTruthy();
        expect(view.getByText(/300 грн за все/)).toBeTruthy();
        expect(
            view.getByRole('link', { name: /допис/ }).getAttribute('href')
        ).toBe('https://t.me/mtg_tradepost/3418');
        // no search box here, and only the channel's own actions
        expect(view.queryByRole('searchbox')).toBeNull();
        expect(view.getByRole('button', { name: 'Схвалити' })).toBeTruthy();
        expect(view.getByRole('button', { name: 'Відхилити' })).toBeTruthy();
    });

    test('approving or rejecting a channel posts the decision and reloads', async () => {
        server([channel()]);
        const view = await open();
        fireEvent.click(view.getByRole('button', { name: 'Схвалити' }));
        await waitFor(() =>
            expect(
                fetches.calls
                    .filter((c) => c.method === 'POST')
                    .map((c) => [c.url, c.body])
            ).toEqual([
                ['/api/admin/channels/mtg_tradepost', { status: 'approved' }]
            ])
        );
        await waitFor(() =>
            expect(
                fetches.calls.filter((c) => c.method === 'GET')
            ).toHaveLength(2)
        );
        fireEvent.click(view.getByRole('button', { name: 'Відхилити' }));
        await waitFor(() =>
            expect(
                fetches.calls.filter((c) => c.method === 'POST').at(-1)!.body
            ).toEqual({
                status: 'rejected'
            })
        );
    });

    test('an approved channel can only be rejected, a rejected one only approved', async () => {
        server([
            channel({ status: 'approved' }),
            channel({
                username: 'other_chan',
                title: 'Other',
                status: 'rejected',
                unclear: [],
                unclearCount: 0
            })
        ]);
        const view = await open();
        expect(view.getAllByRole('button', { name: 'Схвалити' })).toHaveLength(
            1
        );
        expect(view.getAllByRole('button', { name: 'Відхилити' })).toHaveLength(
            1
        );
    });

    test('no channels yet', async () => {
        server([]);
        history.replaceState(null, '', '/admin?tab=channels');
        const view = render(<Moderation />);
        await view.findByText('Каналів із пропозиціями ще немає.');
    });
});
