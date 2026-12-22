import { Bell, List, Trash2 } from 'lucide-react';
import { telegramHandle, type ModeratedSeller } from '@/shared/account';
import { CARDS, plural } from '@/shared/i18n';
import { formatDate } from '@/lib/format';
import { BanButton, type Act } from '@/components/lists/moderated-list-item';
import { Button } from '@/components/ui/button';
import { removeChatUser, setBanned } from '@/lib/account-api';

// A user on /admin's "Користувачі" tab: who they are, their lists' states, how many cards they watch (a badge, so
// buyers who only watch stand out), exchange rate and dates. "Показати списки" opens their lists; a moderator
// can't be banned. Someone made from a chat post, who hasn't signed in, can be removed when they ask (ADR 0015).
export function SellerItem({
    seller,
    busy,
    act,
    onShowLists
}: {
    seller: ModeratedSeller;
    busy: boolean;
    act: Act;
    onShowLists: () => void;
}) {
    return (
        <li className='grid gap-3 rounded-lg border bg-card px-4 py-3'>
            <div className='grid min-w-0 gap-0.5'>
                <p className='min-w-0 font-medium'>
                    {seller.displayName}{' '}
                    <span
                        title='ID користувача'
                        className='font-normal text-muted-foreground tabular-nums'
                    >
                        #{seller.id}
                    </span>{' '}
                    {seller.username !== null ? (
                        <a
                            href={`https://t.me/${seller.username}`}
                            target='_blank'
                            rel='noopener noreferrer'
                            className='font-normal text-primary hover:underline'
                        >
                            @{seller.username}
                        </a>
                    ) : (
                        <span className='font-normal text-muted-foreground'>
                            без @username
                        </span>
                    )}
                    {seller.admin && (
                        <span className='font-normal text-muted-foreground'>
                            {' '}
                            · модератор
                        </span>
                    )}
                    {!seller.joined && (
                        <span className='font-normal text-muted-foreground'>
                            {' '}
                            · з чату, без входу на сайт
                        </span>
                    )}
                    {seller.banned && (
                        <span className='font-normal text-destructive'>
                            {' '}
                            · заблоковано
                        </span>
                    )}
                    {seller.watches > 0 && (
                        <span
                            title='Стежить за картами'
                            className='ml-2 inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 align-middle text-xs font-normal text-muted-foreground tabular-nums'
                        >
                            <Bell className='size-3' />
                            {plural(seller.watches, CARDS)}
                        </span>
                    )}
                </p>
                <SellerLists seller={seller} />
                <p className='text-sm text-muted-foreground'>
                    {seller.usdRate === null
                        ? 'курс не вказано'
                        : `курс ${seller.usdRate.toLocaleString('uk-UA')} ₴ за $1`}
                    {seller.joined ? (
                        <>
                            {' · з нами з '}
                            {formatDate(seller.createdAt)}
                            {' · останній вхід '}
                            {formatDate(seller.lastLoginAt)}
                        </>
                    ) : (
                        <>
                            {' · додано з чату '}
                            {formatDate(seller.createdAt)}
                        </>
                    )}
                </p>
            </div>
            <div className='flex flex-wrap gap-2'>
                <Button size='sm' variant='outline' onClick={onShowLists}>
                    <List />
                    Показати списки
                </Button>
                {!seller.admin && (
                    <BanButton
                        banned={seller.banned}
                        who={telegramHandle(seller)}
                        disabled={busy}
                        onToggle={(banned) =>
                            act(() => setBanned(seller.id, banned))
                        }
                    />
                )}
                {!seller.joined && (
                    <Button
                        size='sm'
                        variant='ghost'
                        disabled={busy}
                        className='text-destructive hover:text-destructive'
                        onClick={() => {
                            if (
                                confirm(
                                    `Видалити ${telegramHandle(seller)} з усіма списками? Наступний імпорт з чатів цю людину пропустить.`
                                )
                            )
                                act(() => removeChatUser(seller.id));
                        }}
                    >
                        <Trash2 />
                        Видалити
                    </Button>
                )}
            </div>
        </li>
    );
}

// "2 схвалені · 1 на перевірці", leaving out states with none; "списків немає" without any.
function SellerLists({ seller }: { seller: ModeratedSeller }) {
    const { pending, approved, rejected } = seller.lists;
    const parts = [
        approved > 0 && {
            text: `схвалено ${approved}`,
            className: 'text-emerald-700 dark:text-emerald-400'
        },
        pending > 0 && {
            text: `на перевірці ${pending}`,
            className: 'text-amber-700 dark:text-amber-400'
        },
        rejected > 0 && {
            text: `відхилено ${rejected}`,
            className: 'text-destructive'
        }
    ].filter((p) => p !== false);
    return (
        <p className='text-sm text-muted-foreground'>
            {parts.length === 0
                ? 'списків немає'
                : parts.map((p, i) => (
                      <span key={p.text}>
                          {i > 0 && ' · '}
                          <span className={p.className}>{p.text}</span>
                      </span>
                  ))}
        </p>
    );
}
