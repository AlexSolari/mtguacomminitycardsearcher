import { useDom } from '../dom';
import { describe, expect, test } from 'bun:test';
import { render, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SupportPage } from '@/pages/support-page';
import { fakeFetch, json } from '../fake-fetch';

useDom();
const fetches = fakeFetch();

const cardNumber = '4242424242424242';
const link = 'https://www.privat24.ua/send/abc12';

// the footer's link and the bank's button read the same
const footer = (view: ReturnType<typeof render>) =>
    within(view.getByRole('navigation', { name: 'Посилання' }));
const main = (view: ReturnType<typeof render>) =>
    within(view.getByRole('main'));

describe('SupportPage', () => {
    test('shows the card in groups of four and copies its digits', async () => {
        fetches.respond(() => json({ cardNumber, link }));
        // userEvent puts a clipboard of its own on the window
        const user = userEvent.setup({ document });
        const view = render(<SupportPage />);

        const copy = await view.findByRole('button', { name: 'Скопіювати' });
        expect(view.getByText('4242 4242 4242 4242')).toBeTruthy();
        await user.click(copy);
        expect(await navigator.clipboard.readText()).toBe(cardNumber);
        expect(
            await view.findByRole('button', { name: 'Скопійовано' })
        ).toBeTruthy();
    });

    test('says so when the browser refuses the clipboard', async () => {
        fetches.respond(() => json({ cardNumber, link }));
        const user = userEvent.setup({ document });
        navigator.clipboard.writeText = () =>
            Promise.reject(new Error('denied'));
        const view = render(<SupportPage />);
        await user.click(
            await view.findByRole('button', { name: 'Скопіювати' })
        );
        expect(
            await view.findByRole('button', { name: 'Не вдалося' })
        ).toBeTruthy();
    });

    test("the bank's link opens in a new tab, and works without a card", async () => {
        fetches.respond(() => json({ cardNumber: null, link }));
        const view = render(<SupportPage />);
        const send = await main(view).findByRole('link', {
            name: 'Підтримати проєкт'
        });
        expect(send.getAttribute('href')).toBe(link);
        expect(send.getAttribute('target')).toBe('_blank');
        expect(view.queryByRole('button', { name: 'Скопіювати' })).toBeNull();
    });

    test('with nowhere to donate it says so, and the footer has no link here', async () => {
        fetches.respond(() => json({ cardNumber: null, link: null }));
        const view = render(<SupportPage />);
        expect(
            await view.findByText(/підтримати проєкт не можна/)
        ).toBeTruthy();
        expect(
            view.queryByRole('link', { name: 'Підтримати проєкт' })
        ).toBeNull();
    });

    test('the footer links here once there is a card or a link', async () => {
        fetches.respond(() => json({ cardNumber, link }));
        const view = render(<SupportPage />);
        const footerLink = await footer(view).findByRole('link', {
            name: 'Підтримати проєкт'
        });
        expect(footerLink.getAttribute('href')).toBe('/support');
    });
});
