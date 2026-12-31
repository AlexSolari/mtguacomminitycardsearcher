import { useRef, useState } from 'react';
import type { ListImportError } from '@/shared/account';
import { CARDS_ACCUSATIVE, plural } from '@/shared/i18n';
import { importList } from '@/lib/account-api';
import { errorText } from '@/lib/api-error';
import { replaceLink } from '@/lib/decklist';
import type { ImportNote } from '@/hooks/use-deck-import';

const IMPORT_ERRORS: Record<ListImportError, string> = {
    'invalid-link':
        'Посилання не на список MTGGoldfish, Moxfield чи ManaBox — пошук його пропустить.',
    'too-many': 'Забагато списків поспіль. Спробуйте ще раз за хвилину.',
    'not-found':
        'Такого списку немає: можливо, його видалили чи зробили приватним.',
    unreadable: 'Не вдалося прочитати список із цієї сторінки.',
    'too-large': 'Список завеликий.',
    unavailable: 'Сайт зі списком не відповів. Спробуйте ще раз трохи згодом.'
};

// Lists linked in the card list (MTGGoldfish, Moxfield, ManaBox): the server reads each, one at a time, and its cards
// take the link's line in the text. `note` says what happened until the next import or `clearNote`.
//
// `updateText` gets a function of the text as it is when a list comes back: the user may have typed on meanwhile, even
// in another form, as a search folds this one away.
export function useListImport(
    updateText: (update: (text: string) => string) => void
) {
    const busy = useRef(false);
    const [importing, setImporting] = useState(false);
    const [note, setNote] = useState<ImportNote | null>(null);

    async function importLinks(links: string[]) {
        if (busy.current || links.length === 0) return;
        busy.current = true;
        setImporting(true);
        setNote(null);
        const done: string[] = [];
        const problems: string[] = [];
        for (const link of new Set(links)) {
            try {
                const list = await importList(link);
                if (list.cards.length === 0) {
                    problems.push('У списку немає карт.');
                    continue;
                }
                updateText((text) => replaceLink(text, link, list.cards));
                done.push(
                    `Імпортовано ${plural(list.cards.length, CARDS_ACCUSATIVE)}` +
                        (list.title ? ` зі списку «${list.title}»` : '')
                );
            } catch (err) {
                problems.push(errorText(err, IMPORT_ERRORS));
            }
        }
        setNote({
            ok: done.length > 0,
            text: [...done, ...new Set(problems)].join(' · ')
        });
        busy.current = false;
        setImporting(false);
    }

    return { importing, note, clearNote: () => setNote(null), importLinks };
}
