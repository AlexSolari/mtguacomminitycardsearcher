import { logger } from '@/server/observability/logger';
import { CARD_NUMBER_DIGITS, type SupportInfo } from '@/shared/support';

// The Luhn check, which every bank card's number passes: it catches any one mistyped digit.
function passesLuhn(digits: string) {
    const sum = [...digits].reverse().reduce((total, char, i) => {
        const doubled = Number(char) * (i % 2 ? 2 : 1);
        return total + (doubled > 9 ? doubled - 9 : doubled);
    }, 0);
    return sum % 10 === 0;
}

// The card in DONATE_CARD_NUMBER, its digits only; null without one. A mistyped number counts as none: donations
// could go to someone else's card. The number itself is never logged.
export function donateCardNumber(
    value = process.env.DONATE_CARD_NUMBER
): string | null {
    if (!value?.trim()) {
        logger.info('donations by card number are off', {
            reason: 'DONATE_CARD_NUMBER is not set'
        });
        return null;
    }
    const digits = value.replace(/[\s-]/g, '');
    if (
        !/^\d+$/.test(digits) ||
        digits.length !== CARD_NUMBER_DIGITS ||
        !passesLuhn(digits)
    ) {
        logger.warn('donations by card number are off', {
            reason: 'DONATE_CARD_NUMBER is not a valid card number'
        });
        return null;
    }
    return digits;
}

// The bank's transfer link in DONATE_LINK; null without one, or when it isn't an https address.
export function donateLink(value = process.env.DONATE_LINK): string | null {
    if (!value?.trim()) {
        logger.info('donations by link are off', {
            reason: 'DONATE_LINK is not set'
        });
        return null;
    }
    const url = URL.parse(value.trim());
    if (url?.protocol !== 'https:') {
        logger.warn('donations by link are off', {
            reason: 'DONATE_LINK is not an https link'
        });
        return null;
    }
    return url.href;
}

// GET /api/support. The footer asks on every page, so browsers keep the answer for five minutes.
export const supportHandler = (support: SupportInfo) => (): Response =>
    Response.json(support, {
        headers: { 'Cache-Control': 'public, max-age=300' }
    });
