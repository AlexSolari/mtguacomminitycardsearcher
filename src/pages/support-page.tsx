import { BankCard } from '@/components/bank-card';
import { TransferButton } from '@/components/transfer-button';
import { Loading, Notice, PageLayout } from '@/components/layout/page-layout';
import { useSupport } from '@/hooks/use-support';

// /support: where donations go and what they pay for. The footer links here. No title: the
// button says it.
export function SupportPage() {
    const support = useSupport();
    return (
        <PageLayout>
            {support === undefined ? (
                <Loading />
            ) : support === null ? (
                <Notice>
                    Зараз підтримати проєкт не можна. Спробуйте пізніше.
                </Notice>
            ) : (
                <div className='grid grid-cols-1 items-center gap-7 sm:grid-cols-2'>
                    {support.cardNumber && (
                        <BankCard digits={support.cardNumber} />
                    )}
                    <div className='grid grid-cols-1 gap-4 leading-relaxed text-muted-foreground'>
                        <p>
                            Пошук безкоштовний і без реклами. Донати допомагають
                            оплачувати сервер і додавати нові магазини.
                        </p>
                        {support.link && <TransferButton link={support.link} />}
                        <p>
                            Не маєте змоги? Розкажіть про сайт друзям, це теж
                            допомагає.
                        </p>
                    </div>
                </div>
            )}
        </PageLayout>
    );
}
