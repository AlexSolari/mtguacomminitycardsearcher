// GET /api/support's answer: where donations go. Each is null when it isn't configured; with neither, the site says
// nothing about donating.
export type SupportInfo = {
    cardNumber: string | null; // a bank card's number, its digits only
    link: string | null; // https, a bank's page for sending money
};

// Digits in a Ukrainian bank card's number.
export const CARD_NUMBER_DIGITS = 16;
