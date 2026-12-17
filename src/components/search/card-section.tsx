import { Fragment, memo, useId, useState } from 'react';
import { AlertTriangle, FilterX, Loader2, SearchX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toggled } from '@/lib/sets';
import { OFFERS, plural } from '@/shared/i18n';
import { offerGroup, offerKey, splitMatches } from '@/lib/results';
import type {
    CardResult,
    OfferGroup,
    SearchError,
    SearchResult
} from '@/shared/search-result';
import { manualSearchUrl, SHOP_INFO } from '@/shared/shops';
import { formatPrice } from '@/lib/format';
import { ResultTable } from '@/components/search/result-table';
import { ManualCheckTile, ResultTile } from '@/components/search/result-tile';
import { WatchLink } from '@/components/search/watch-link';
import {
    GroupDivider,
    RESULT_GRID,
    SectionHeader
} from '@/components/search/section-parts';

const describeError = (e: SearchError) =>
    e.shop
        ? `Пошук у ${SHOP_INFO[e.shop].label} не вдався (${e.message})`
        : `Не вдалося виконати пошук: ${e.message}`;

// Memoized: the page re-renders on every keystroke in the card list, and a big deck can have
// thousands of tiles on screen. A section only needs to re-render when its result changes.
// Both views are rendered, and the one not chosen is hidden by CSS (`data-view` on ResultsPanel), so switching
// views re-renders nothing.
export const CardSection = memo(function CardSection({
    result,
    count,
    hidden = 0
}: {
    result: SearchResult; // already filtered (filterResult)
    count: number; // copies wanted
    hidden?: number; // offers the filters hide
}) {
    const { exact, auctions, traders, channels, art, other, min, best } =
        splitMatches(result);
    const links = result.links;
    const isBest = (link: CardResult) => best.has(link);
    const hasExact = exact.length > 0;
    // Secondary groups — fuzzy "other matches" ("The Walls of Ba Sing Se" for "Ba Sing Se") and Art Series — are
    // dimmed and start collapsed, but only when something better is shown above them; otherwise they're the result.
    const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(
        () => new Set()
    );
    const toggleGroup = (key: string) =>
        setOpenGroups((prev) => toggled(prev, key));
    const idPrefix = useId();
    const manualChecks = result.errors.flatMap((err) => {
        const url = manualSearchUrl(err, result.card);
        return url && err.shop ? [{ shop: err.shop, url }] : [];
    });
    const specs: {
        key: OfferGroup;
        label: string | null;
        note?: string; // a line under the divider
        links: CardResult[];
        secondary: boolean;
    }[] = [
        { key: 'exact', label: null, links: exact, secondary: false },
        {
            key: 'auctions',
            label: 'Аукціони',
            links: auctions,
            secondary: false
        },
        // Players' lists and public channels' posts are one section: both are people selling in Telegram. Players
        // first (by USD price), then channels (by asking price); the two prices aren't comparable.
        {
            key: 'traders',
            label: 'Гравці та канали',
            note: 'Карти зі списків гравців і оголошення з публічних Telegram-каналів. Ціни гравців — TCGplayer у доларах (у гривнях — за курсом продавця), для орієнтиру; ціну в каналі вказує автор допису, сайт її не перевіряє, а допис може бути застарілим. Про наявність, ціну й угоду домовляйтеся з продавцем у Telegram. Сайт не є стороною угоди.',
            links: [...traders, ...channels],
            secondary: false
        },
        {
            key: 'other',
            label: hasExact
                ? 'Інші збіги'
                : 'Точних збігів немає · схожі назви',
            links: other,
            secondary: hasExact
        },
        {
            key: 'art',
            label: 'Art Series',
            links: art,
            secondary: hasExact || other.length > 0
        }
    ];
    const groups = specs.map((group) => ({
        ...group,
        collapse: group.secondary
            ? {
                  open: openGroups.has(group.key),
                  toggle: () => toggleGroup(group.key)
              }
            : undefined
    }));

    return (
        <section className='result-section flex flex-col gap-4 animate-in fade-in slide-in-from-bottom-2 duration-500'>
            <SectionHeader
                title={result.card}
                typed={result.typed}
                count={count}
                status={
                    (result.errors.length > 0 || !!result.pending?.length) && (
                        <>
                            {/* rounded-2xl, not a pill: a long error wraps, and a pill's ends turn it into an oval */}
                            {result.errors.map((err) => (
                                <span
                                    key={err.shop ?? 'request'}
                                    className='inline-flex items-center gap-1.5 rounded-2xl border border-destructive/30 bg-destructive/10 px-2.5 py-0.5 text-xs text-destructive'
                                >
                                    <AlertTriangle className='size-3.5 shrink-0' />
                                    <span>{describeError(err)}</span>
                                </span>
                            ))}
                            {/* the text in one span: as the flex box's direct children, its pieces were columns */}
                            {result.pending?.length ? (
                                <span className='inline-flex items-center gap-1.5 text-xs text-muted-foreground'>
                                    <Loader2 className='size-3.5 shrink-0 animate-spin' />
                                    <span>
                                        Ще шукаємо в{' '}
                                        {result.pending
                                            .map((s) => SHOP_INFO[s].label)
                                            .join(', ')}
                                        …
                                    </span>
                                </span>
                            ) : null}
                        </>
                    )
                }
            >
                {min !== null && (
                    <span>
                        від{' '}
                        <span className='font-semibold text-primary tabular-nums'>
                            {formatPrice(min)}
                        </span>
                    </span>
                )}
                <span className='rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums'>
                    {plural(links.length, OFFERS)}
                    {hidden > 0 && (
                        <span className='text-muted-foreground/80'>
                            {' '}
                            · приховано {hidden}
                        </span>
                    )}
                </span>
                <WatchLink
                    card={result.card}
                    label
                    className='rounded-full border px-2 py-0.5 text-xs hover:border-primary/40'
                />
            </SectionHeader>

            {links.length === 0 ? (
                hidden > 0 ? (
                    <div className='flex items-center gap-3 rounded-xl border border-dashed px-4 py-6 text-sm text-muted-foreground'>
                        <FilterX className='size-5 shrink-0' />
                        Жодна пропозиція не відповідає фільтрам.
                    </div>
                ) : (
                    result.errors.length === 0 &&
                    !result.pending?.length && (
                        <div className='flex items-center gap-3 rounded-xl border border-dashed px-4 py-6 text-sm text-muted-foreground'>
                            <SearchX className='size-5 shrink-0' />
                            Не знайдено в жодному магазині.
                        </div>
                    )
                )
            ) : (
                groups.map(
                    (group) =>
                        group.links.length > 0 && (
                            <Fragment key={group.key}>
                                {group.label && (
                                    <GroupDivider
                                        label={group.label}
                                        count={group.links.length}
                                        expanded={group.collapse?.open}
                                        onToggle={group.collapse?.toggle}
                                        controls={`${idPrefix}-${group.key}`}
                                    />
                                )}
                                {group.collapse &&
                                !group.collapse.open ? null : (
                                    <div
                                        id={`${idPrefix}-${group.key}`}
                                        className={cn(
                                            'flex flex-col gap-3',
                                            group.secondary &&
                                                'opacity-70 transition-opacity hover:opacity-100'
                                        )}
                                    >
                                        {group.note && (
                                            <p className='text-xs text-muted-foreground'>
                                                {group.note}
                                            </p>
                                        )}
                                        <div className='group-data-[view=grid]/results:hidden'>
                                            <ResultTable
                                                links={group.links}
                                                isBest={isBest}
                                                card={result.card}
                                                group={group.key}
                                            />
                                        </div>
                                        <div
                                            className={cn(
                                                RESULT_GRID,
                                                'group-data-[view=table]/results:hidden'
                                            )}
                                        >
                                            {group.links.map((link) => (
                                                <ResultTile
                                                    key={offerKey(link)}
                                                    link={link}
                                                    best={isBest(link)}
                                                    card={result.card}
                                                    group={offerGroup(
                                                        link,
                                                        group.key
                                                    )}
                                                />
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </Fragment>
                        )
                )
            )}

            {manualChecks.length > 0 && (
                <>
                    <GroupDivider
                        label='Перевірте вручну'
                        count={manualChecks.length}
                    />
                    <div className={RESULT_GRID}>
                        {manualChecks.map((m) => (
                            <ManualCheckTile
                                key={m.shop}
                                shop={m.shop}
                                card={result.card}
                                url={m.url}
                            />
                        ))}
                    </div>
                </>
            )}
        </section>
    );
});
