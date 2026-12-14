// The site's users are in Ukraine, so the server's daily rhythm (lists read at night, moderators' notifications
// silent late in the evening) goes by Kyiv's clock. Daylight saving is the time zone's business.
export const KYIV_TZ = 'Europe/Kyiv';

const HOUR = new Intl.DateTimeFormat('en-GB', {
    timeZone: KYIV_TZ,
    hour: 'numeric',
    hourCycle: 'h23'
});

export const kyivHour = (at: number) => Number(HOUR.format(at));

// en-CA writes dates as YYYY-MM-DD
const DAY = new Intl.DateTimeFormat('en-CA', {
    timeZone: KYIV_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
});

// The Kyiv calendar day at `at`, as YYYY-MM-DD
export const kyivDay = (at: number) => DAY.format(at);

// The `count` calendar days ending with `last` (YYYY-MM-DD), oldest first. Plain calendar arithmetic: no time zone.
export function daysEnding(last: string, count: number) {
    const end = Date.parse(`${last}T00:00:00Z`);
    return Array.from({ length: count }, (_, i) =>
        new Date(end - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10)
    );
}
