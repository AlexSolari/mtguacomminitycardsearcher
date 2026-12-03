import { Bell } from 'lucide-react';
import { cn } from '@/lib/utils';

// Where a search sends someone who wants to hear when cards turn up: /watches with the cards to add (one fills the
// form; several are offered to add at once), in a new tab so the search stays open.
export const watchUrl = (cards: string | string[]) =>
    `/watches?${new URLSearchParams([cards].flat().map((card) => ['add', card]))}`;

// 🔔 for a card in the results; `label` adds the word, where there's room (the card's section header).
export function WatchLink({
    card,
    label = false,
    className
}: {
    card: string;
    label?: boolean;
    className?: string;
}) {
    return (
        <a
            href={watchUrl(card)}
            target='_blank'
            rel='noopener'
            title='Повідомити в Telegram, коли з’явиться'
            aria-label={`Стежити за «${card}»`}
            className={cn(
                'inline-flex items-center gap-1 rounded-md text-muted-foreground transition-colors outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50',
                className
            )}
        >
            <Bell className='size-4 shrink-0' />
            {label && <span>Стежити</span>}
        </a>
    );
}
