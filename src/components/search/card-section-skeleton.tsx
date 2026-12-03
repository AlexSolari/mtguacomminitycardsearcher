import { Loader2 } from 'lucide-react';
import { RESULT_GRID, SectionHeader } from '@/components/search/section-parts';

// A card's section while its first shop is still searching.
export function CardSectionSkeleton({
    name,
    count
}: {
    name: string;
    count: number;
}) {
    return (
        <section className='flex flex-col gap-4'>
            <SectionHeader title={name} count={count}>
                <Loader2 className='size-4 animate-spin' />
            </SectionHeader>
            <div className={RESULT_GRID}>
                {Array.from({ length: 4 }, (_, i) => (
                    <div
                        key={i}
                        className='flex flex-col gap-3 rounded-xl border bg-card/40 p-2'
                        style={{ animationDelay: `${i * 120}ms` }}
                    >
                        <div className='aspect-488/680 animate-pulse rounded-lg bg-muted' />
                        <div className='h-3.5 w-3/4 animate-pulse rounded bg-muted' />
                        <div className='mb-1 h-3 w-1/2 animate-pulse rounded bg-muted' />
                    </div>
                ))}
            </div>
        </section>
    );
}
