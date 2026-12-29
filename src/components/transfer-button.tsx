import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Opens the bank's page for donating.
export function TransferButton({ link }: { link: string }) {
    return (
        <Button asChild className='h-11 font-semibold'>
            <a href={link} target='_blank' rel='noopener noreferrer'>
                <ExternalLink />
                Підтримати проєкт
            </a>
        </Button>
    );
}
