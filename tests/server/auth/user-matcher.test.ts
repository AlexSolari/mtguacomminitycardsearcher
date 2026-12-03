import { expect, test } from 'bun:test';
import { userMatcher } from '@/server/auth/user-matcher';

const ivan = { username: 'IvanTrades', displayName: 'Іван Петренко' };
const olha = { username: 'olha', displayName: 'Ольга' };

test('"@name" is the start of the username, ignoring case', () => {
    expect([ivan, olha].filter(userMatcher('@ivan'))).toEqual([ivan]);
    // a piece from the middle isn't the start
    expect([ivan, olha].filter(userMatcher('@trades'))).toEqual([]);
});

test('anything else is a piece of the username or Telegram name, Cyrillic case ignored too', () => {
    expect([ivan, olha].filter(userMatcher('trades'))).toEqual([ivan]);
    expect([ivan, olha].filter(userMatcher('ПЕТРЕНКО'))).toEqual([ivan]);
    expect([ivan, olha].filter(userMatcher('ольга'))).toEqual([olha]);
});
