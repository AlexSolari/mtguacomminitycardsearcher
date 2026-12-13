import { useState } from 'react';
import { STATS_PERIODS, type CardStat, type StatsPeriod } from '@/shared/stats';
import { CARDS, CLICKS, SEARCHES, SHOPS_LOCATIVE, plural } from '@/shared/i18n';
import { Button } from '@/components/ui/button';
import { Loading, Notice } from '@/components/layout/page-layout';
import { SERVER_ERROR } from '@/lib/api-error';
import { useLoader } from '@/hooks/use-loader';
import { fetchStats } from '@/lib/account-api';
import { formatDate, formatPrice } from '@/lib/format';
import { searchQuery } from '@/lib/search-url';

const PERIOD_LABELS: Record<StatsPeriod, string> = {
    7: '7 днів',
    30: '30 днів',
    90: '90 днів',
    365: 'Рік'
};

// The moderators' "Статистика" tab (/admin): the most searched cards, and those no shop had, over a period. A
// visitor's searches for a card count once a day, and only names placed as cards count (ADR 0016). `onError` gets a
// failed load (a 401 reloads the page).
export function SearchStats({
    onError
}: {
    onError: (err: unknown) => boolean;
}) {
    const [days, setDays] = useState<StatsPeriod>(STATS_PERIODS[0]);
    const data = useLoader(() => fetchStats(days), [days], onError);

    return (
        <>
            <div
                role='group'
                aria-label='Період'
                className='flex flex-wrap gap-2'
            >
                {[...STATS_PERIODS]
                    .sort((a, b) => a - b)
                    .map((d) => (
                        <Button
                            key={d}
                            aria-pressed={days === d}
                            variant={days === d ? 'secondary' : 'ghost'}
                            size='sm'
                            onClick={() => setDays(d)}
                        >
                            {PERIOD_LABELS[d]}
                        </Button>
                    ))}
            </div>
            {data === undefined ? (
                <Loading />
            ) : data === null ? (
                <Notice tone='error'>{SERVER_ERROR}</Notice>
            ) : (
                <>
                    <p className='text-sm text-muted-foreground'>
                        {plural(data.searches, SEARCHES)},{' '}
                        {plural(data.cards, CARDS)},{' '}
                        {plural(data.clicks, CLICKS)} до магазинів. Пошуки
                        одного відвідувача рахуються раз на день.
                    </p>
                    <StatsTable
                        title='Найпопулярніші карти'
                        empty='Пошуків ще немає.'
                        rows={data.popular}
                    />
                    <StatsTable
                        title='Карти, яких немає в жодному магазині'
                        empty='Таких карт немає.'
                        rows={data.unstocked}
                    />
                </>
            )}
        </>
    );
}

function StatsTable({
    title,
    empty,
    rows
}: {
    title: string;
    empty: string;
    rows: CardStat[];
}) {
    return (
        <section className='grid gap-2'>
            <h2 className='text-lg font-semibold'>{title}</h2>
            {rows.length === 0 ? (
                <p className='text-muted-foreground'>{empty}</p>
            ) : (
                <div className='overflow-x-auto rounded-md border bg-card'>
                    <table className='w-full text-sm'>
                        <thead className='text-left text-muted-foreground'>
                            <tr className='border-b'>
                                <th className='px-3 py-2 font-medium'>Карта</th>
                                <th className='px-3 py-2 text-right font-medium'>
                                    Пошуки
                                </th>
                                <th className='px-3 py-2 text-right font-medium'>
                                    Переходи
                                </th>
                                <th className='px-3 py-2 font-medium'>
                                    Востаннє
                                </th>
                                <th className='px-3 py-2 font-medium'>
                                    Наявність
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => (
                                <tr
                                    key={row.card}
                                    className='border-b last:border-0'
                                >
                                    <td className='px-3 py-2'>
                                        <a
                                            href={`/${searchQuery([{ name: row.card, count: 1 }])}`}
                                            className='text-primary hover:underline'
                                        >
                                            {row.card}
                                        </a>
                                    </td>
                                    <td className='px-3 py-2 text-right tabular-nums'>
                                        {row.searches}
                                    </td>
                                    <td className='px-3 py-2 text-right tabular-nums'>
                                        {row.clicks}
                                    </td>
                                    <td className='px-3 py-2 whitespace-nowrap text-muted-foreground'>
                                        {formatDate(row.lastAt)}
                                    </td>
                                    <td className='px-3 py-2 text-muted-foreground'>
                                        {stock(row)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}

// what the card's latest search found
function stock(row: CardStat) {
    const parts = [
        row.shops > 0
            ? `в ${plural(row.shops, SHOPS_LOCATIVE)}${row.minPrice === null ? '' : `, від ${formatPrice(row.minPrice)}`}`
            : 'немає в магазинах'
    ];
    if (row.traders) parts.push('є у гравців');
    if (row.failed) parts.push('не всі магазини відповіли');
    return parts.join(' · ');
}
