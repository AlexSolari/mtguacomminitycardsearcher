import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { Segments, type Segment } from '@/components/segments';
import { useTheme } from '@/hooks/use-theme';
import type { ThemePreference } from '@/lib/theme';

const option = (
    value: ThemePreference,
    label: string,
    Icon: LucideIcon
): Segment<ThemePreference> => ({
    value,
    label,
    title: label,
    content: <Icon className='size-4.5' />
});
const OPTIONS = [
    option('system', 'Як у системі', Monitor),
    option('light', 'Світла тема', Sun),
    option('dark', 'Темна тема', Moon)
];

export function ThemeToggle({ className }: { className?: string }) {
    const [preference, setPreference] = useTheme();
    return (
        <Segments
            label='Тема'
            value={preference}
            options={OPTIONS}
            onChange={setPreference}
            className={className}
            segmentClassName='size-8 cursor-pointer justify-center sm:size-9'
        />
    );
}
