import { useDom } from '../../dom';
import { describe, expect, test } from 'bun:test';
import { useState } from 'react';
import { fireEvent, render } from '@testing-library/react';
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

describe('OrderToggle', () => {
    test('the segments pick an order', () => {
        const { view, changes } = renderToggle();
        fireEvent.click(view.getByRole('radio', { name: 'Гравці першими' }));
        expect(changes).toEqual(['players']);
        expect(
            view
                .getByRole('radio', { name: 'Гравці першими' })
                .getAttribute('aria-checked')
        ).toBe('true');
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
