import { describe, expect, test } from 'bun:test';
import { ROBOTS_TXT } from '@/server/http/robots';

// The rules of the group that names `agent`, as "Disallow: /api/" lines.
const rulesFor = (agent: string) =>
    ROBOTS_TXT.split('\n\n')
        .find((group) => group.split('\n').includes(`User-agent: ${agent}`))!
        .split('\n')
        .filter((line) => /^(Allow|Disallow):/.test(line));

describe('robots.txt', () => {
    test('crawlers may read the main page, but not start searches or open what needs a sign-in', () => {
        expect(rulesFor('*')).toEqual([
            'Disallow: /?',
            'Disallow: /api/',
            'Disallow: /admin',
            'Disallow: /lists',
            'Disallow: /watches',
            'Disallow: /stats'
        ]);
    });

    test('a link shared in a chat still gets its preview', () => {
        for (const bot of ['TelegramBot', 'Twitterbot', 'facebookexternalhit'])
            expect(rulesFor(bot)).toEqual(['Disallow: /api/']);
    });
});
