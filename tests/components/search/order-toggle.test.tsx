import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OrderToggle } from '@/components/search/order-toggle';
import type { OfferOrder } from '@/lib/offer-order';

useDom();

function renderToggle() {
    const changes: OfferOrder[] = [];
    function Toggle() {
        const [order, setOrder] = useState<OfferOrder>('shops');
        return (
            <OrderToggle
                order={order}
                onChange={(next) => {
                    changes.push(next);
                    setOrder(next);
                }}
            />
        );
    }
    return { view: render(<Toggle />), changes };
}

const isPicked = (view: ReturnType<typeof render>, name: string) =>
    (view.getByRole('radio', { name }) as HTMLInputElement).checked;

describe('OrderToggle', () => {
    test('the segments pick an order', () => {
        const { view, changes } = renderToggle();
        fireEvent.click(view.getByRole('radio', { name: 'Гравці першими' }));
        expect(changes).toEqual(['players']);
        expect(isPicked(view, 'Гравці першими')).toBe(true);
    });

    test('Tab reaches the picked one, and the arrow keys pick another', async () => {
        const { view, changes } = renderToggle();
        const user = userEvent.setup({ document });
        const radio = (name: string) => view.getByRole('radio', { name });
        await user.tab(); // the phones' menu, hidden by CSS on wider screens
        await user.tab();
        expect(document.activeElement).toBe(radio('Магазини першими'));
        await user.keyboard('{ArrowRight}');
        expect(changes).toEqual(['players']);
        expect(document.activeElement).toBe(radio('Гравці першими'));
        // out of the group with one Tab
        await user.tab();
        expect(document.activeElement).toBe(document.body);
    });

    test('on phones a menu picks it, and names the order picked', () => {
        const { view, changes } = renderToggle();
        const menu = view.getByRole('combobox', { name: 'Порядок' });
        const button = menu.closest('label')!.querySelector(':scope > span')!;
        expect(button.textContent).toBe('Порядок');
        fireEvent.change(menu, { target: { value: 'mixed' } });
        expect(changes).toEqual(['mixed']);
        expect(button.textContent).toBe('Разом');
    });
});
