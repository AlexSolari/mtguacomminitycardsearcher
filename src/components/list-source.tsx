import type { ListSource } from '@/shared/account';

// The sites lists are read from (the traders' lists, the watches' and the search's imports), by name and icon.

export const SOURCE_LABELS: Record<ListSource, string> = {
    mtggoldfish: 'MTGGoldfish',
    manabox: 'ManaBox',
    moxfield: 'Moxfield'
};

// The sources' icons, loaded from their sites like the shops' (SHOP_INFO). MTGGoldfish's /favicon.ico is empty
// (it's behind Cloudflare), so it's the icon its pages link to.
const SOURCE_ICONS: Record<ListSource, string> = {
    mtggoldfish:
        'https://assets1.mtggoldfish.com/assets/goldfish-32-921a4c78.png',
    manabox: 'https://manabox.app/favicon.ico',
    moxfield: 'https://moxfield.com/favicon.ico'
};

// A source's name with its icon, in running text: the icon is the text's size and sits on its baseline
// (-0.125em centres a 1em square on lowercase letters), the name keeps the text's style.
export function SourceName({ source }: { source: ListSource }) {
    return (
        <span className='whitespace-nowrap'>
            <img
                src={SOURCE_ICONS[source]}
                alt=''
                className='mr-1 inline-block size-[1em] rounded-sm align-[-0.125em]'
                loading='lazy'
            />
            {SOURCE_LABELS[source]}
        </span>
    );
}

// Every source, in the order the pages name them.
export const LIST_SOURCES: ListSource[] = [
    'mtggoldfish',
    'moxfield',
    'manabox'
];
