import { useDom } from '../../dom';
import { expect, test } from 'bun:test';
import { render } from '@testing-library/react';
import { ModeratedWatches } from '@/components/watches/moderated-watches';
import type { ModeratedWatches as Watches } from '@/shared/watches';
import { fakeFetch, json } from '../../fake-fetch';

useDom();
const fetches = fakeFetch();

test.each([
    [1, 1, 'Стежить 1 користувач. Перевіряємо 1 карту з 400,'],
    [2, 3, 'Стежить 2 користувачі. Перевіряємо 3 карти з 400,'],
    [5, 21, 'Стежить 5 користувачів. Перевіряємо 21 карту з 400,']
])('%p watching %p cards: %s', async (users, cards, expected) => {
    const body: Watches = { watchers: [], users, cards, capacity: 400 };
    fetches.respond(() => json(body));
    const view = render(
        <ModeratedWatches
            query=''
            reloads={0}
            busy={false}
            act={async () => {}}
            onError={() => false}
        />
    );
    const line = await view.findByText(/^Стеж/);
    expect(line.textContent).toStartWith(expected);
});
