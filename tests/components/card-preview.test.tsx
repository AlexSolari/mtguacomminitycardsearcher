import { useDom } from '../dom';
import { describe, expect, test } from 'bun:test';
import { fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CardPreview } from '@/components/card-preview';

useDom();

const renderPreview = () =>
    render(
        <CardPreview card='Mox Diamond'>
            <a href='/?q=Mox+Diamond'>Mox Diamond</a>
        </CardPreview>
    );

const preview = () =>
    document.body.querySelector<HTMLElement>('[data-testid=card-preview]');

describe('CardPreview', () => {
    test("links to the card's Scryfall page in a new tab", () => {
        const view = renderPreview();
        const link = view.getByRole('link', {
            name: 'Mox Diamond на Scryfall'
        });
        expect(link.getAttribute('href')).toBe(
            'https://scryfall.com/search?q=%21%22Mox+Diamond%22'
        );
        expect(link.getAttribute('target')).toBe('_blank');
        expect(preview()).toBeNull();
    });

    test("a mouse over the name shows Scryfall's image until it leaves", async () => {
        const view = renderPreview();
        const events = userEvent.setup({ document });

        await events.hover(view.getByRole('link', { name: 'Mox Diamond' }));
        // outside the table, so its scrolling box doesn't clip it
        expect(preview()!.parentElement).toBe(document.body);
        const img = preview()!.querySelector('img')!;
        expect(img.getAttribute('src')).toContain('exact=Mox+Diamond');
        expect(img.getAttribute('src')).toContain('version=normal');

        await events.unhover(view.getByRole('link', { name: 'Mox Diamond' }));
        expect(preview()).toBeNull();
    });

    test('a scroll hides it, as it would stay where the name was', async () => {
        const view = renderPreview();
        const events = userEvent.setup({ document });
        await events.hover(view.getByRole('link', { name: 'Mox Diamond' }));
        expect(preview()).not.toBeNull();

        window.dispatchEvent(new Event('scroll'));
        await view.findByRole('link', { name: 'Mox Diamond' });
        expect(preview()).toBeNull();
    });

    test("the card's name in place of an image Scryfall doesn't have", async () => {
        const view = renderPreview();
        const events = userEvent.setup({ document });
        await events.hover(view.getByRole('link', { name: 'Mox Diamond' }));
        fireEvent.error(preview()!.querySelector('img')!);
        expect(preview()!.textContent).toBe('Mox Diamond');
    });

    test("the keyboard's focus shows it, on the name and on the Scryfall link, until it moves on", async () => {
        render(
            <>
                <CardPreview card='Mox Diamond'>
                    <a href='/?q=Mox+Diamond'>Mox Diamond</a>
                </CardPreview>
                <button type='button'>next</button>
            </>
        );
        const events = userEvent.setup({ document });
        await events.tab();
        expect(preview()).not.toBeNull();
        await events.tab();
        expect(document.activeElement!.getAttribute('aria-label')).toBe(
            'Mox Diamond на Scryfall'
        );
        expect(preview()).not.toBeNull();
        await events.tab();
        expect(preview()).toBeNull();
    });

    // happy-dom takes any focus for the keyboard's, so a whole tap (which focuses the link) can't be tested here
    test('a touch over the name shows nothing: touch has the Scryfall link', () => {
        const view = renderPreview();
        fireEvent.pointerOver(view.getByRole('link', { name: 'Mox Diamond' }), {
            pointerType: 'touch'
        });
        expect(preview()).toBeNull();
    });
});
