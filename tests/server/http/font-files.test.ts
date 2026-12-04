import { describe, expect, test } from 'bun:test';
import { FONT_FILES, fontRoutes } from '@/server/http/font-files';

describe('fontRoutes', () => {
    test('serves each font as woff2, cached', async () => {
        const routes = await fontRoutes();
        expect(Object.keys(routes).sort()).toEqual(
            Object.keys(FONT_FILES)
                .map((name) => `/fonts/${name}`)
                .sort()
        );
        for (const res of Object.values(routes)) {
            expect(res.headers.get('Content-Type')).toBe('font/woff2');
            expect(res.headers.get('Cache-Control')).toContain('max-age=');
            const bytes = new Uint8Array(await res.clone().arrayBuffer());
            expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('wOF2');
        }
    });

    test("index.html's @font-face rules use exactly the fonts served", async () => {
        const html = await Bun.file(
            new URL('../../../src/index.html', import.meta.url)
        ).text();
        const used = [...html.matchAll(/url\('\/fonts\/([^']+)'\)/g)].map(
            (m) => m[1]
        );
        expect(used.sort()).toEqual(Object.keys(FONT_FILES).sort());
    });
});
