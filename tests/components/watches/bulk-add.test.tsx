import { useDom } from '../../dom';
import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render } from '@testing-library/react';
import { BulkAdd } from '@/components/watches/bulk-add';
import type { SavedMany } from '@/hooks/use-my-watches';
import type { Watch } from '@/shared/watches';

useDom();

const watched = (card: string, id = 1): Watch => ({
    id,
    card,
    maxPrice: 100,
    createdAt: 0,
    expiresAt: 0,
    checkedAt: null,
    notifiedAt: null,
    found: 0,
    fromPrice: null
});

function renderPanel({
    cards,
    watching = [],
    room = 50,
    onAdd = async (names: string[]): Promise<SavedMany> => ({
        added: names.map((c, i) => watched(c, i + 10)),
        failed: []
    })
}: {
    cards: string[];
    watching?: Watch[];
    room?: number;
    onAdd?: (cards: string[]) => Promise<SavedMany>;
}) {
    const add = mock(onAdd);
    const done = mock(() => {});
    const view = render(
        <BulkAdd
            intro='Стежити за цими картами?'
            cards={cards}
            watched={watching}
            room={room}
            onAdd={add}
            onDone={done}
        />
    );
    return { view, add, done };
}

const box = (view: ReturnType<typeof render>, card: string) =>
    view.getByRole('checkbox', { name: card }) as HTMLInputElement;
const addButton = (view: ReturnType<typeof render>) =>
    view.getByRole('button', { name: /Стежити за/ }) as HTMLButtonElement;
const names = (count: number) =>
    Array.from({ length: count }, (_, i) => `Card ${i + 1}`);

describe('BulkAdd', () => {
    test('with room for all, every card is ticked, and the button adds them all', async () => {
        const { view, add } = renderPanel({ cards: ['Sol Ring', 'Opt'] });
        expect(box(view, 'Sol Ring').checked).toBe(true);
        expect(box(view, 'Opt').checked).toBe(true);
        expect(addButton(view).textContent).toBe('Стежити за всіма (2)');

        await act(async () => fireEvent.click(addButton(view)));
        expect(add).toHaveBeenCalledWith(['Sol Ring', 'Opt']);
        expect(
            view.getByText('Додано до стеження: Sol Ring, Opt.')
        ).toBeTruthy();
    });

    test('cards already watched are left out, whatever their spelling, and named', async () => {
        const { view, add } = renderPanel({
            cards: ['Aether Vial', 'Opt'],
            watching: [watched('Æther Vial')]
        });
        expect(
            view.queryByRole('checkbox', { name: 'Aether Vial' })
        ).toBeNull();
        expect(view.getByText('Уже стежите: Aether Vial.')).toBeTruthy();
        await act(async () => fireEvent.click(addButton(view)));
        expect(add).toHaveBeenCalledWith(['Opt']);
    });

    test('everything watched already: nothing to pick', () => {
        const { view } = renderPanel({
            cards: ['Opt'],
            watching: [watched('Opt')]
        });
        expect(
            view.getByText('Ви вже стежите за всіма цими картами.')
        ).toBeTruthy();
    });

    test('with less room than cards, none is ticked, and only up to the room can be', async () => {
        const { view, add } = renderPanel({
            cards: ['Sol Ring', 'Opt', 'Ponder'],
            room: 2
        });
        expect(
            view.getByText('Виберіть до 2: стільки ще можна додати.')
        ).toBeTruthy();
        expect(box(view, 'Sol Ring').checked).toBe(false);
        expect(addButton(view).disabled).toBe(true);

        fireEvent.click(box(view, 'Sol Ring'));
        fireEvent.click(box(view, 'Ponder'));
        // full: the rest are locked, the ticked ones can still be unticked
        expect(box(view, 'Opt').disabled).toBe(true);
        expect(box(view, 'Ponder').disabled).toBe(false);
        expect(addButton(view).textContent).toBe('Стежити за вибраними (2)');

        await act(async () => fireEvent.click(addButton(view)));
        expect(add).toHaveBeenCalledWith(['Sol Ring', 'Ponder']);
    });

    test('with no room at all, it says to make some', () => {
        const { view } = renderPanel({ cards: ['Opt'], room: 0 });
        expect(view.getByText(/Місця більше немає/)).toBeTruthy();
        expect(box(view, 'Opt').disabled).toBe(true);
    });

    test('a long list shows its first 40, with a filter, and keeps ticked cards in view', () => {
        const { view } = renderPanel({ cards: names(45), room: 5 });
        expect(view.getAllByRole('checkbox')).toHaveLength(40);
        fireEvent.click(box(view, 'Card 3'));

        const filter = view.getByLabelText('Знайти карту в списку');
        fireEvent.change(filter, { target: { value: 'card 4' } });
        // Card 4 and Card 40–45, and the ticked Card 3
        expect(
            view
                .getAllByRole('checkbox')
                .map((b) => b.parentElement!.textContent)
        ).toEqual([
            'Card 4',
            'Card 40',
            'Card 41',
            'Card 42',
            'Card 43',
            'Card 44',
            'Card 45',
            'Card 3'
        ]);

        fireEvent.change(filter, { target: { value: 'Sol Ring' } });
        expect(view.getByText('У списку такої карти немає.')).toBeTruthy();

        fireEvent.change(filter, { target: { value: '' } });
        fireEvent.click(
            view.getByRole('button', { name: 'Показати всі (45)' })
        );
        expect(view.getAllByRole('checkbox')).toHaveLength(45);
    });

    test('a short list has no filter', () => {
        const { view } = renderPanel({ cards: names(20) });
        expect(view.queryByLabelText('Знайти карту в списку')).toBeNull();
    });

    test('shows which cards failed and why, beside those added', async () => {
        const { view } = renderPanel({
            cards: ['Sol Ring', 'Sol Rnig'],
            onAdd: async () => ({
                added: [watched('Sol Ring')],
                failed: [{ card: 'Sol Rnig', reason: 'Не знаємо такої карти.' }]
            })
        });
        await act(async () => fireEvent.click(addButton(view)));
        expect(view.getByText('Додано до стеження: Sol Ring.')).toBeTruthy();
        expect(view.getByRole('alert').textContent).toBe(
            'Sol Rnig: Не знаємо такої карти.'
        );
    });

    test('while adding, nothing can change', async () => {
        let answer!: (saved: SavedMany) => void;
        const { view, done } = renderPanel({
            cards: ['Opt'],
            onAdd: () => new Promise((resolve) => (answer = resolve))
        });
        fireEvent.click(addButton(view));
        expect(addButton(view).disabled).toBe(true);
        expect(box(view, 'Opt').disabled).toBe(true);
        expect(
            (
                view.getByRole('button', {
                    name: 'Не треба'
                }) as HTMLButtonElement
            ).disabled
        ).toBe(true);
        await act(async () => answer({ added: [watched('Opt')], failed: [] }));
        expect(done).not.toHaveBeenCalled();
    });

    test('"no thanks" closes it', () => {
        const { view, done } = renderPanel({ cards: ['Opt'] });
        fireEvent.click(view.getByRole('button', { name: 'Не треба' }));
        expect(done).toHaveBeenCalledTimes(1);
    });
});
