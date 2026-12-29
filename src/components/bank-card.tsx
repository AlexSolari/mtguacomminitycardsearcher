import { useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import logo from '@/favicon.svg';
import { formatCardNumber } from '@/lib/format';

const LABELS = {
    idle: { icon: Copy, text: 'Скопіювати' },
    copied: { icon: Check, text: 'Скопійовано' },
    failed: { icon: X, text: 'Не вдалося' }
};

// How long the button says what happened before it offers to copy again.
const SHOWN_MS = 2000;

// The bank card donations go to, drawn in the logo's indigo and gold in both themes, with a button that copies its
// digits. The number can be selected by hand too, for browsers that refuse the clipboard.
export function BankCard({ digits }: { digits: string }) {
    return (
        <div className='mx-auto flex aspect-[1.586] w-full max-w-sm flex-col justify-between rounded-2xl border border-[#f2c35b]/45 bg-linear-to-br from-[#3a2d63] to-[#1a1530] p-5 text-[#f2f0f7] shadow-xl shadow-black/25 sm:p-6'>
            <div className='flex items-center justify-between'>
                <span className='font-semibold'>Card Searcher</span>
                <img src={logo} alt='' className='size-11 rounded-[22%]' />
            </div>
            <span className='text-lg font-semibold tracking-wide whitespace-nowrap tabular-nums sm:text-xl'>
                {formatCardNumber(digits)}
            </span>
            <div className='flex items-center justify-between gap-3'>
                <span className='text-sm text-[#cfc8e6]'>
                    На хостинг і розробку
                </span>
                <CopyButton digits={digits} />
            </div>
        </div>
    );
}

function CopyButton({ digits }: { digits: string }) {
    const [state, setState] = useState<keyof typeof LABELS>('idle');
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);

    const copy = async () => {
        let next: typeof state = 'copied';
        try {
            await navigator.clipboard.writeText(digits);
        } catch {
            next = 'failed';
        }
        setState(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setState('idle'), SHOWN_MS);
    };

    const { icon: Icon, text } = LABELS[state];
    // the card is dark in both themes, so the button's gold is the dark theme's; as wide as its longest label, so
    // it doesn't jump when that changes
    return (
        <button
            type='button'
            onClick={copy}
            title='Скопіювати номер картки'
            className='inline-flex h-10 min-w-34 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#f2c35b] px-3 text-sm font-semibold text-[#1a1530] outline-none transition-colors hover:bg-[#f2c35b]/90 focus-visible:ring-[3px] focus-visible:ring-[#f2c35b]/50'
        >
            <Icon className='size-4' />
            <span aria-live='polite'>{text}</span>
        </button>
    );
}
