export const error = (message: string, status: number) =>
    Response.json({ error: message }, { status });
export const noContent = () => new Response(null, { status: 204 });
export const noStore = { 'Cache-Control': 'no-store' };

// Longer than any username, list title, card name or link; anything longer is cut.
export const MAX_QUERY = 200;
// A moderator's search: the request's `?q=`, trimmed and cut to MAX_QUERY.
export const searchQuery = (req: Request) =>
    new URL(req.url).searchParams.get('q')?.trim().slice(0, MAX_QUERY);

// A route's `:id`, when it's one a row could have.
export const rowId = (id: string) => {
    const n = Number(id);
    return /^\d{1,15}$/.test(id) && n > 0 ? n : null;
};
