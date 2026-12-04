import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

// The tiles' grid, in a card's section and its skeleton.
export const RESULT_GRID =
    'grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4';

// `typed`: the name as entered, when the server corrected it to `title`
// `status`: shop errors and shops still searching, between the title and the price; leave it out when there are none
export function SectionHeader({
    title,
    typed,
    count,
    status,
    children
}: {
    title: string;
    typed?: string;
    count: number;
    status?: ReactNode;
    children?: ReactNode;
}) {
    return (
        <div className='flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b pb-3'>
            <div className='flex flex-col'>
                <h2 className='font-display text-xl font-semibold tracking-wide'>
                    {title}
                    {count > 1 && (
                        <span className='ml-2 text-base text-muted-foreground tabular-nums'>
                            ×{count}
                        </span>
                    )}
                </h2>
                {typed && (
                    <span className='text-xs text-muted-foreground'>
                        Виправлено з «{typed}»
                    </span>
                )}
            </div>
            {/* Phones: a row of its own under the title and the price. Wider: between them, but at least 16rem
                wide, else it wraps; squeezed into the gap left over, long errors became narrow ovals that ran
                under the price. */}
            {status && (
                <div className='order-last flex min-w-0 basis-full flex-wrap items-center gap-2 sm:order-0 sm:flex-[1_1_16rem] sm:self-center'>
                    {status}
                </div>
            )}
            <div className='ml-auto flex items-center gap-3 text-sm text-muted-foreground'>
                {children}
            </div>
        </div>
    );
}

// A group's label and count over a rule. With `expanded` + `onToggle`, it's a button that shows/hides its group.
export function GroupDivider({
    label,
    count,
    expanded,
    onToggle,
    controls
}: {
    label: string;
    count: number;
    expanded?: boolean;
    onToggle?: () => void;
    controls?: string;
}) {
    const content = (
        <>
            {onToggle && (
                <ChevronRight
                    className={cn(
                        'size-3.5 shrink-0 transition-transform duration-200',
                        expanded && 'rotate-90'
                    )}
                />
            )}
            <span>{label}</span>
            <span className='rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums'>
                {count}
            </span>
            <span className='h-px flex-1 bg-border' />
        </>
    );
    const base = 'flex items-center gap-3 pt-2 text-sm text-muted-foreground';
    return onToggle ? (
        <button
            type='button'
            onClick={onToggle}
            aria-expanded={expanded}
            aria-controls={controls}
            className={cn(
                base,
                'w-full cursor-pointer rounded-sm text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
            )}
        >
            {content}
        </button>
    ) : (
        <div className={base}>{content}</div>
    );
}
