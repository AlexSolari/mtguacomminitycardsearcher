import { ChevronDown, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

// One of a few choices, as a button like the filters' menus that opens the phone's own picker: a native <select>,
// transparent, over the button. On phones it stands in for a row of segments that wouldn't fit beside the rest.
// The button reads `label` at the default choice; at any other it reads that choice, highlighted like a filter that's on.
export function SelectMenu<T extends string>({
    label,
    icon: Icon,
    value,
    defaultValue,
    options,
    onChange,
    className
}: {
    label: string;
    icon: LucideIcon;
    value: T;
    defaultValue: T;
    options: { value: T; label: string }[];
    onChange: (value: T) => void;
    className?: string;
}) {
    const changed = value !== defaultValue;
    return (
        <label
            className={cn(
                'relative inline-flex items-center gap-1.5 rounded-lg border bg-card px-3 py-1.5 text-xs font-medium transition',
                'has-[select:focus-visible]:ring-2 has-[select:focus-visible]:ring-ring',
                changed
                    ? 'border-primary/50 text-primary'
                    : 'text-muted-foreground hover:text-foreground',
                className
            )}
        >
            <Icon className='size-3.5' />
            <span>
                {changed
                    ? options.find((o) => o.value === value)?.label
                    : label}
            </span>
            <ChevronDown className='size-3.5' />
            <select
                aria-label={label}
                value={value}
                onChange={(e) => onChange(e.target.value as T)}
                className='absolute inset-0 size-full cursor-pointer opacity-0'
            >
                {options.map((o) => (
                    <option key={o.value} value={o.value}>
                        {o.label}
                    </option>
                ))}
            </select>
        </label>
    );
}
