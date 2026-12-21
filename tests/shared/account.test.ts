import { expect, test } from 'bun:test';
import { telegramHandle } from '@/shared/account';

test("a user's @username, else their name: a chat's poster may have none (ADR 0024)", () => {
    expect(telegramHandle({ username: 'trader', displayName: 'Trader' })).toBe(
        '@trader'
    );
    expect(telegramHandle({ username: null, displayName: 'Олег' })).toBe(
        'Олег'
    );
});
