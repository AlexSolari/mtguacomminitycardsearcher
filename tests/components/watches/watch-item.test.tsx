import { useDom } from '../../dom';
import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render } from '@testing-library/react';
import { WatchItem } from '@/components/watches/watch-item';
import type { Watch } from '@/shared/watches';

useDom();

const DAY = 24 * 60 * 60_000;
const NOW = Date.UTC(2026, 11, 7, 12);

const watch = (patch: Partial<Watch> = {}): Watch => ({
    id: 1,
    card: 'Sol Ring',
    maxPrice: null,
    createdAt: NOW - 10 * DAY,
    expiresAt: NOW + 30 * DAY,
    checkedAt: NOW - DAY,
    notifiedAt: null,
    found: 0,
    fromPrice: null,
    ...patch
});

function renderItem(
    w: Watch,
    onSave: (maxPrice: number | null) => Promise<Watch | null> = async (
        maxPrice
    ) => ({ ...w, maxPrice })
) {
    const save = mock(onSave);
    const remove = mock(() => {});
    const view = render(
        <ul>
            <WatchItem watch={w} now={NOW} onSave={save} onRemove={remove} />
        </ul>
    );
    return { view, save, remove };
}

const priceField = (view: ReturnType<typeof render>) =>
    view.getByLabelText(/Найвища ціна/) as HTMLInputElement;
const saveButton = (view: ReturnType<typeof render>) =>
    view.getByRole('button', { name: 'Зберегти ціну' }) as HTMLButtonElement;

describe('WatchItem', () => {
    test('links the card to its search and says whether it is in stock', () => {
        const { view } = renderItem(watch({ found: 3, fromPrice: 120 }));
        const name = view.getByRole('link', { name: 'Sol Ring' });
        expect(name.getAttribute('href')).toBe('/?q=Sol+Ring');
        expect(view.getByText(/Є: 3 пропозиції · від 120 ₴/)).toBeTruthy();
    });

    test('before its first check, and when nothing was found', () => {
        expect(
            renderItem(watch({ checkedAt: null })).view.getByText(
                'Ще не перевіряли'
            )
        ).toBeTruthy();
        expect(
            renderItem(watch()).view.getByText('Немає в наявності')
        ).toBeTruthy();
    });

    test('the price limit is changed in place, and saved as a number', async () => {
        const { view, save } = renderItem(watch({ maxPrice: 200 }));
        fireEvent.click(view.getByRole('button', { name: /до 200 ₴/ }));
        expect(priceField(view).value).toBe('200');

        fireEvent.change(priceField(view), { target: { value: '150' } });
        await act(async () => {
            fireEvent.submit(priceField(view).form!);
        });
        expect(save).toHaveBeenCalledWith(150);
        // saved: back to the label
        expect(view.queryByLabelText(/Найвища ціна/)).toBeNull();
    });

    test('an empty limit is any price', async () => {
        const { view, save } = renderItem(watch({ maxPrice: 200 }));
        fireEvent.click(view.getByRole('button', { name: /до 200 ₴/ }));
        fireEvent.change(priceField(view), { target: { value: ' ' } });
        await act(async () => fireEvent.click(saveButton(view)));
        expect(save).toHaveBeenCalledWith(null);
    });

    test('a limit that is no price cannot be saved', () => {
        const { view, save } = renderItem(watch());
        fireEvent.click(view.getByRole('button', { name: /будь-яка ціна/ }));
        for (const typed of ['12.5', 'abc', '0']) {
            fireEvent.change(priceField(view), { target: { value: typed } });
            expect(priceField(view).getAttribute('aria-invalid')).toBe('true');
            expect(saveButton(view).disabled).toBe(true);
            fireEvent.submit(priceField(view).form!);
        }
        expect(save).not.toHaveBeenCalled();
    });

    test('saving waits for the answer, and saves once however often it is pressed', async () => {
        let answer!: (saved: Watch) => void;
        const { view, save } = renderItem(
            watch(),
            () => new Promise<Watch>((resolve) => (answer = resolve))
        );
        fireEvent.click(view.getByRole('button', { name: /будь-яка ціна/ }));
        fireEvent.change(priceField(view), { target: { value: '90' } });
        fireEvent.submit(priceField(view).form!);
        expect(saveButton(view).disabled).toBe(true);
        fireEvent.submit(priceField(view).form!);
        expect(save).toHaveBeenCalledTimes(1);

        await act(async () => answer(watch({ maxPrice: 90 })));
        expect(view.queryByLabelText(/Найвища ціна/)).toBeNull();
    });

    test('a failed save keeps the field open with what was typed, to try again', async () => {
        let works = false;
        const { view, save } = renderItem(watch({ maxPrice: 200 }), async () =>
            works ? watch({ maxPrice: 150 }) : null
        );
        fireEvent.click(view.getByRole('button', { name: /до 200 ₴/ }));
        fireEvent.change(priceField(view), { target: { value: '150' } });
        await act(async () => fireEvent.click(saveButton(view)));
        expect(priceField(view).value).toBe('150');
        expect(saveButton(view).disabled).toBe(false);

        works = true;
        await act(async () => fireEvent.click(saveButton(view)));
        expect(save.mock.calls).toEqual([[150], [150]]);
        expect(view.queryByLabelText(/Найвища ціна/)).toBeNull();
    });

    test('a price changed again while the last one is being saved stays in the field', async () => {
        let answer!: (saved: Watch) => void;
        const { view } = renderItem(
            watch(),
            () => new Promise<Watch>((resolve) => (answer = resolve))
        );
        fireEvent.click(view.getByRole('button', { name: /будь-яка ціна/ }));
        fireEvent.change(priceField(view), { target: { value: '90' } });
        fireEvent.submit(priceField(view).form!);
        fireEvent.change(priceField(view), { target: { value: '95' } });
        await act(async () => answer(watch({ maxPrice: 90 })));
        expect(priceField(view).value).toBe('95');
    });

    test('Escape or the cross cancels, saving nothing', () => {
        const { view, save } = renderItem(watch());
        const open = () =>
            fireEvent.click(
                view.getByRole('button', { name: /будь-яка ціна/ })
            );
        open();
        fireEvent.keyDown(priceField(view), { key: 'Escape' });
        expect(view.queryByLabelText(/Найвища ціна/)).toBeNull();
        open();
        fireEvent.click(view.getByRole('button', { name: 'Скасувати' }));
        expect(view.queryByLabelText(/Найвища ціна/)).toBeNull();
        expect(save).not.toHaveBeenCalled();
    });

    test('a watch far from its end offers no renewal', () => {
        const { view } = renderItem(watch());
        expect(view.queryByRole('button', { name: /Поновити/ })).toBeNull();
    });

    test('a watch near its end shows when, and renews at its price', () => {
        const { view, save } = renderItem(
            watch({ maxPrice: 300, expiresAt: NOW + 3 * DAY })
        );
        expect(view.getByText(/діє до/)).toBeTruthy();
        fireEvent.click(view.getByRole('button', { name: /Поновити/ }));
        expect(save).toHaveBeenCalledWith(300);
    });

    test('an expired watch says so and can be renewed', () => {
        const { view, save } = renderItem(
            watch({ found: 2, expiresAt: NOW - DAY })
        );
        expect(view.getByText(/Закінчилося/)).toBeTruthy();
        // what it found before it ended no longer counts
        expect(view.queryByText(/Є:/)).toBeNull();
        fireEvent.click(view.getByRole('button', { name: /Поновити/ }));
        expect(save).toHaveBeenCalledWith(null);
    });

    test('the bin removes it', () => {
        const { view, remove } = renderItem(watch());
        fireEvent.click(view.getByRole('button', { name: 'Не стежити' }));
        expect(remove).toHaveBeenCalledTimes(1);
    });
});
