import { Heart } from 'lucide-react';
import { TransferButton } from '@/components/transfer-button';
import { useSupport } from '@/hooks/use-support';

// Under a finished search's results: asks for a donation once the site has been of use. Only by the bank's link, so
// nothing without one; the card's number is on /support. `relative`: the last result section reaches 3rem below
// itself (.result-section in index.css), and would otherwise lie over this line and take its clicks.
export function SupportLine() {
    const link = useSupport()?.link;
    if (!link) return null;
    return (
        <section
            aria-labelledby='support-line'
            className='relative flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/10 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6'
        >
            <div>
                <h2
                    id='support-line'
                    className='flex items-center gap-2 font-semibold'
                >
                    <Heart className='size-5 shrink-0 text-primary' />
                    Знайшли, що шукали?
                </h2>
                <p className='mt-1 text-sm leading-relaxed text-muted-foreground'>
                    Донати йдуть на хостинг і розробку.
                </p>
            </div>
            <TransferButton link={link} />
        </section>
    );
}
