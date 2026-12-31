// Ukrainian plural forms: 1 карта · 2 карти · 5 карт (21 карта, 22 карти, 25 карт, 11 карт…)
const rules = new Intl.PluralRules('uk');

export type PluralForms = { one: string; few: string; many: string };

export function plural(n: number, forms: PluralForms) {
    const rule = rules.select(n);
    return `${n} ${rule === 'one' ? forms.one : rule === 'few' ? forms.few : forms.many}`;
}

export const CARDS: PluralForms = { one: 'карта', few: 'карти', many: 'карт' };
// accusative, as in "шукаємо 1 карту": after a verb that acts on them
export const CARDS_ACCUSATIVE: PluralForms = { ...CARDS, one: 'карту' };
export const OFFERS: PluralForms = {
    one: 'пропозиція',
    few: 'пропозиції',
    many: 'пропозицій'
};
export const POSTS: PluralForms = {
    one: 'допис',
    few: 'дописи',
    many: 'дописів'
};
export const BIDS: PluralForms = {
    one: 'ставка',
    few: 'ставки',
    many: 'ставок'
};
// A search refused for going over the server's limit (HTTP 429), shown after "Не вдалося виконати пошук: ".
// `retryAfter` is the response's Retry-After header, in seconds.
export function tooManySearches(retryAfter: string | null) {
    const seconds = Number(retryAfter);
    if (!Number.isFinite(seconds) || seconds <= 0)
        return 'забагато пошуків, спробуйте трохи пізніше';
    const wait =
        seconds < 90
            ? `${Math.ceil(seconds)} с`
            : `${Math.ceil(seconds / 60)} хв`;
    return `забагато пошуків, спробуйте ще раз за ${wait}`;
}

// genitive, as in "з 3 файлів" / "з 2 файлів" — after "з" every count takes the genitive plural except 1 ("з 1 файлу")
export const FILES: PluralForms = {
    one: 'файлу',
    few: 'файлів',
    many: 'файлів'
};
// locative, as in "у 2 файлах" / "у 21 файлі"
export const FILES_LOCATIVE: PluralForms = {
    one: 'файлі',
    few: 'файлах',
    many: 'файлах'
};
export const LISTS: PluralForms = {
    one: 'список',
    few: 'списки',
    many: 'списків'
};
export const USERS: PluralForms = {
    one: 'користувач',
    few: 'користувачі',
    many: 'користувачів'
};
export const DAYS: PluralForms = { one: 'день', few: 'дні', many: 'днів' };
export const SEARCHES: PluralForms = {
    one: 'пошук',
    few: 'пошуки',
    many: 'пошуків'
};
// offers opened from the results
export const CLICKS: PluralForms = {
    one: 'перехід',
    few: 'переходи',
    many: 'переходів'
};
export const HOURS: PluralForms = {
    one: 'година',
    few: 'години',
    many: 'годин'
};
export const SHOPS: PluralForms = {
    one: 'магазин',
    few: 'магазини',
    many: 'магазинів'
};
// locative, as in "в 9 магазинах" / "в 1 магазині"
export const SHOPS_LOCATIVE: PluralForms = {
    one: 'магазині',
    few: 'магазинах',
    many: 'магазинах'
};
// genitive, as in "не більше 10 списків" / "не більше 1 списку"
export const LISTS_GENITIVE: PluralForms = {
    one: 'списку',
    few: 'списків',
    many: 'списків'
};
