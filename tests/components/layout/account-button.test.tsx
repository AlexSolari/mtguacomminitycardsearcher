import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccountButton } from '@/components/layout/account-button';
import type { AuthState, CurrentUser } from '@/shared/account';

useDom();

const user = (patch: Partial<CurrentUser> = {}): CurrentUser => ({
    username: 'trader',
    displayName: 'Trader Joe',
    photoUrl: null,
    admin: false,
    ...patch
});

const signedIn = (u = user()): AuthState => ({ user: u, loginEnabled: true });

describe('AccountButton', () => {
    test('signed out, signs in with Telegram and comes back to this page with its query, or without one too long', () => {
        const href = () => {
            const view = render(
                <AccountButton auth={{ user: null, loginEnabled: true }} />
            );
            const next = new URL(
                view
                    .getByRole('link', { name: 'Увійти' })
                    .getAttribute('href')!,
                location.origin
            ).searchParams.get('next');
            view.unmount();
            return next;
        };
        history.replaceState(null, '', '/?q=Sol+Ring');
        expect(href()).toBe('/?q=Sol+Ring');
        history.replaceState(null, '', `/?q=${'a'.repeat(600)}`);
        expect(href()).toBe('/');
    });

    test('shows nothing while asking, when the server is unreachable, or without sign-in', () => {
        for (const auth of [
            undefined,
            null,
            { user: null, loginEnabled: false }
        ]) {
            const view = render(<AccountButton auth={auth} />);
            expect(view.container.innerHTML).toBe('');
            view.unmount();
        }
    });

    test("signed in, opens a menu of the account's pages", async () => {
        const view = render(<AccountButton auth={signedIn()} />);
        const button = view.getByRole('button', { name: 'Акаунт Trader Joe' });
        expect(button.getAttribute('aria-expanded')).toBe('false');
        expect(view.queryByRole('navigation')).toBeNull();

        await userEvent.setup({ document }).click(button);

        expect(button.getAttribute('aria-expanded')).toBe('true');
        const links = view
            .getAllByRole('link')
            .map((a) => [a.textContent, a.getAttribute('href')]);
        expect(links).toEqual([
            ['Стежити за картами', '/watches'],
            ['Мої списки', '/lists'],
            ['Статистика', '/stats']
        ]);
        view.getByText('@trader');
        view.getByRole('button', { name: 'Вийти' });
    });

    test('offers moderation to moderators', async () => {
        const view = render(
            <AccountButton auth={signedIn(user({ admin: true }))} />
        );
        await userEvent
            .setup({ document })
            .click(view.getByRole('button', { name: /Акаунт/ }));
        expect(
            view.getByRole('link', { name: 'Модерація' }).getAttribute('href')
        ).toBe('/admin');
    });

    test('closes on Escape, giving the focus back, and on a click outside', async () => {
        const view = render(
            <>
                <AccountButton auth={signedIn()} />
                <p>outside</p>
            </>
        );
        const events = userEvent.setup({ document });
        const button = view.getByRole('button', { name: /Акаунт/ });

        await events.click(button);
        await events.keyboard('{Escape}');
        expect(view.queryByRole('navigation')).toBeNull();
        expect(document.activeElement).toBe(button);

        await events.click(button);
        await events.click(view.getByText('outside'));
        expect(view.queryByRole('navigation')).toBeNull();
    });

    test('a mouse opens it by hovering, keeps it open on a click, and closes it by leaving', async () => {
        const view = render(<AccountButton auth={signedIn()} />);
        const events = userEvent.setup({ document });
        const button = view.getByRole('button', { name: /Акаунт/ });

        await events.hover(button);
        expect(button.getAttribute('aria-expanded')).toBe('true');
        await events.click(button);
        expect(button.getAttribute('aria-expanded')).toBe('true');

        // moving into the menu keeps it open
        await events.hover(view.getByRole('link', { name: 'Мої списки' }));
        await Bun.sleep(250);
        expect(view.getByRole('navigation')).toBeTruthy();

        await events.unhover(button);
        await events.pointer({ target: document.body });
        await Bun.sleep(250);
        expect(button.getAttribute('aria-expanded')).toBe('false');
    });

    test('the keyboard toggles it', async () => {
        const view = render(<AccountButton auth={signedIn()} />);
        const events = userEvent.setup({ document });
        const button = view.getByRole('button', { name: /Акаунт/ });
        button.focus();
        await events.keyboard('{Enter}');
        expect(button.getAttribute('aria-expanded')).toBe('true');
        await events.keyboard('{Enter}');
        expect(button.getAttribute('aria-expanded')).toBe('false');
    });

    test('closes when one of its pages is followed', async () => {
        const view = render(<AccountButton auth={signedIn()} />);
        const events = userEvent.setup({ document });
        await events.click(view.getByRole('button', { name: /Акаунт/ }));
        await events.click(view.getByRole('link', { name: 'Мої списки' }));
        expect(view.queryByRole('navigation')).toBeNull();
        expect(location.pathname).toBe('/lists');
    });

    test('shows the profile photo, without a referrer, and the first letter if it fails to load', () => {
        const view = render(
            <AccountButton
                auth={signedIn(
                    user({ photoUrl: 'https://cdn4.telesco.pe/file/a.jpg' })
                )}
            />
        );
        const button = view.getByRole('button', { name: 'Акаунт Trader Joe' });
        const img = button.querySelector('img')!;
        expect(img.getAttribute('src')).toBe(
            'https://cdn4.telesco.pe/file/a.jpg'
        );
        expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
        expect(button.textContent).toBe('');

        fireEvent.error(img);
        expect(button.querySelector('img')).toBeNull();
        expect(button.textContent).toBe('T');
    });

    test('without a photo, shows the first letter', () => {
        const view = render(<AccountButton auth={signedIn()} />);
        expect(
            view.getByRole('button', { name: 'Акаунт Trader Joe' }).textContent
        ).toBe('T');
    });

    test('shows the whole first character of a name that starts with an emoji', () => {
        const view = render(
            <AccountButton
                auth={signedIn(user({ displayName: '🐉 Dragon' }))}
            />
        );
        view.getByText('🐉');
    });
});
