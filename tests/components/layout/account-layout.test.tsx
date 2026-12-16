import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { render } from '@testing-library/react';
import { AccountLayout } from '@/components/layout/account-layout';
import type { AuthState } from '@/shared/account';

useDom();

const signedIn = (admin = false): AuthState => ({
    user: {
        username: 'trader',
        displayName: 'Trader Joe',
        photoUrl: null,
        admin
    },
    loginEnabled: true
});

const tabs = (view: ReturnType<typeof render>) =>
    view.getByRole('navigation', { name: 'Розділи акаунта' });

describe('AccountLayout', () => {
    test('signed in, the tabs mark the open page, beside the account menu', () => {
        const view = render(
            <AccountLayout page='/lists' title='Мої списки' auth={signedIn()}>
                content
            </AccountLayout>
        );
        const links = [...tabs(view).querySelectorAll('a')].map((a) => [
            a.textContent,
            a.getAttribute('aria-current')
        ]);
        expect(links).toEqual([
            ['Стежити за картами', null],
            ['Мої списки', 'page'],
            ['Статистика', null]
        ]);
        view.getByRole('button', { name: 'Акаунт Trader Joe' });
        // the tabs take the title's place
        expect(view.queryByRole('heading', { name: 'Мої списки' })).toBeNull();
    });

    test('moderators get a tab for moderation', () => {
        const view = render(
            <AccountLayout
                page='/admin'
                title='Модерація'
                auth={signedIn(true)}
            >
                content
            </AccountLayout>
        );
        expect(tabs(view).textContent).toContain('Модерація');
    });

    test("signed out, it's the page's title under the full header", () => {
        const view = render(
            <AccountLayout
                page='/watches'
                title='Стежити за картами'
                auth={{ user: null, loginEnabled: true }}
            >
                content
            </AccountLayout>
        );
        view.getByRole('heading', { name: 'Стежити за картами' });
        expect(
            view.queryByRole('navigation', { name: 'Розділи акаунта' })
        ).toBeNull();
    });
});
