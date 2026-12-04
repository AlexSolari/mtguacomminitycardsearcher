// The site's fonts, served by us from the @fontsource packages rather than by Google: Google's stylesheet held back
// the first paint until it loaded (13 s once), and sent every visitor's IP to Google.
// `src/index.html` declares them in an inline <style> (@font-face, a `unicode-range` per subset, so a page loads only
// the subsets its letters need). Bun's bundler inlines any font a stylesheet imports, the whole package as base64 in
// the CSS, and resolves a preload link's href as a file, so neither the CSS nor a <link> can point at these routes.
// Latin, Latin Extended (₴ is in it) and Cyrillic; the rest (Greek, Vietnamese) falls back to the system font.
export const FONT_FILES: Record<string, string> = {
    'inter-latin.woff2':
        '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
    'inter-latin-ext.woff2':
        '@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2',
    'inter-cyrillic.woff2':
        '@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2',
    'cinzel-latin.woff2':
        '@fontsource-variable/cinzel/files/cinzel-latin-wght-normal.woff2',
    'forum-latin.woff2': '@fontsource/forum/files/forum-latin-400-normal.woff2',
    'forum-cyrillic.woff2':
        '@fontsource/forum/files/forum-cyrillic-400-normal.woff2'
};

// A route per font, `/fonts/<name>`, with the file read once at startup. A week's cache: the names don't change
// when a package update changes a file, so it can't be immutable.
export async function fontRoutes(): Promise<Record<string, Response>> {
    const routes: Record<string, Response> = {};
    for (const [name, spec] of Object.entries(FONT_FILES)) {
        const bytes = await Bun.file(
            Bun.resolveSync(spec, import.meta.dir)
        ).bytes();
        routes[`/fonts/${name}`] = new Response(bytes, {
            headers: {
                'Content-Type': 'font/woff2',
                'Cache-Control': 'public, max-age=604800'
            }
        });
    }
    return routes;
}
