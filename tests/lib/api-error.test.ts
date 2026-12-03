import {
    afterAll,
    afterEach,
    beforeAll,
    describe,
    expect,
    test
} from 'bun:test';
import {
    ApiError,
    errorText,
    reloadIfSignedOut,
    SERVER_ERROR
} from '@/lib/api-error';

describe('reloadIfSignedOut', () => {
    let reloads = 0;
    const realLocation = globalThis.location;
    // tests run outside a browser: a stand-in location counts the reloads
    beforeAll(() => {
        globalThis.location = {
            reload: () => reloads++
        } as unknown as Location;
    });
    afterAll(() => {
        globalThis.location = realLocation;
    });
    afterEach(() => (reloads = 0));

    test('a 401 reloads the page, to sign in again', () => {
        expect(reloadIfSignedOut(new ApiError(401, null))).toBe(true);
        expect(reloads).toBe(1);
    });

    test('anything else is left to the caller: a 403 would reload in a loop', () => {
        for (const err of [
            new ApiError(403, null),
            new ApiError(500, null),
            new TypeError('Failed to fetch')
        ])
            expect(reloadIfSignedOut(err)).toBe(false);
        expect(reloads).toBe(0);
    });
});

describe('errorText', () => {
    const messages = { 'too-many': 'Забагато.' };

    test("the server's error code in the caller's words", () => {
        expect(errorText(new ApiError(400, 'too-many'), messages)).toBe(
            'Забагато.'
        );
    });

    test('anything without a message of its own is the server error', () => {
        for (const err of [
            new ApiError(400, 'unknown-code'),
            new ApiError(500, null),
            // not an own property of the messages
            new ApiError(400, 'toString'),
            new TypeError('Failed to fetch')
        ])
            expect(errorText(err, messages)).toBe(SERVER_ERROR);
        expect(errorText(new ApiError(400, 'too-many'))).toBe(SERVER_ERROR);
    });
});
