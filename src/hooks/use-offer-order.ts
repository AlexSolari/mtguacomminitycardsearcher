import { useCallback, useState } from 'react';
import { parseOrder, type OfferOrder } from '@/lib/offer-order';

// The offers' order, remembered per browser like the view and the filters.
const ORDER_KEY = 'searcher:order';

function loadOrder(): OfferOrder {
    try {
        return parseOrder(localStorage.getItem(ORDER_KEY));
    } catch {
        return 'shops';
    }
}

export function useOfferOrder() {
    const [order, setOrder] = useState<OfferOrder>(loadOrder);
    const changeOrder = useCallback((next: OfferOrder) => {
        setOrder(next);
        try {
            localStorage.setItem(ORDER_KEY, next);
        } catch {} // private mode / blocked storage — the choice just won't persist
    }, []);
    return [order, changeOrder] as const;
}
