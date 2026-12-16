import { useDom } from '../dom';
import { expect, test } from 'bun:test';
import { render, within } from '@testing-library/react';
import { StatsPage } from '@/pages/stats-page';
import { fakeFetch, json } from '../fake-fetch';

useDom();
const fetches = fakeFetch();

// useAccount keeps the first answer for the document's life, so the file has one signed-in user
test('any signed-in user sees the statistics, with a tab of their own', async () => {
    fetches.respond(({ url }) =>
        url === '/api/auth/me'
            ? json({
                  user: {
                      username: 'buyer',
                      displayName: 'Buyer',
                      photoUrl: null,
                      admin: false
                  },
                  loginEnabled: true
              })
            : json({
                  days: 30,
                  searches: 0,
                  cards: 0,
                  clicks: 0,
                  popular: [],
                  trending: [],
                  halves: null,
                  unstocked: [],
                  daily: [],
                  counts: { popular: 0, trending: 0, unstocked: 0 }
              })
    );
    history.replaceState(null, '', '/stats');
    const view = render(<StatsPage />);
    await view.findByText('Пошуків ще немає.');
    expect(fetches.calls.map((c) => c.url)).toEqual([
        '/api/auth/me',
        '/api/stats?days=30'
    ]);
    const tabs = within(
        view.getByRole('navigation', { name: 'Розділи акаунта' })
    );
    expect(
        tabs
            .getByRole('link', { name: 'Статистика' })
            .getAttribute('aria-current')
    ).toBe('page');
    expect(tabs.queryByRole('link', { name: 'Модерація' })).toBeNull();
});
