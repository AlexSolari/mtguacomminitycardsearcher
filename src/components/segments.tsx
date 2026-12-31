import { useId, type ReactNode, type Ref } from 'react';
import { cn } from '@/lib/utils';

export type Segment<T extends string> = {
    value: T;
    label: string;
    // shown in place of the label, which then names it for screen readers
    content?: ReactNode;
    title?: string;
};

// One of a few choices, in a row. Each is a real radio button, transparent, over its segment: they bring the keys of
// a radio group (Tab to the picked one, arrows to pick another), as in PlanOptions.
export function Segments<T extends string>({
    label,
    value,
    options,
    onChange,
    className,
    segmentClassName = 'gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs font-medium',
    ref
}: {
    label: string;
    value: T;
    options: Segment<T>[];
    onChange: (value: T) => void;
    className?: string;
    segmentClassName?: string;
    ref?: Ref<HTMLDivElement>;
}) {
    const name = useId();
    return (
        <div
            ref={ref}
            role='radiogroup'
            aria-label={label}
            className={cn(
                'inline-flex items-center rounded-lg border bg-card p-0.5',
                className
            )}
        >
            {options.map((o) => (
                <label
                    key={o.value}
                    title={o.title}
                    className={cn(
                        'relative inline-flex items-center rounded-md transition select-none',
                        'has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring',
                        segmentClassName,
                        o.value === value
                            ? 'bg-primary-fill text-primary-foreground shadow'
                            : 'text-muted-foreground hover:text-foreground'
                    )}
                >
                    <input
                        type='radio'
                        name={name}
                        checked={o.value === value}
                        onChange={() => onChange(o.value)}
                        aria-label={o.label}
                        className='absolute inset-0 size-full cursor-[inherit] opacity-0'
                    />
                    {o.content ?? o.label}
                </label>
            ))}
        </div>
    );
}
