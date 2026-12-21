// GET /api/usd-rate's answer: the National Bank of Ukraine's official hryvnia rate for the dollar. The mixed order
// shows players' TCGplayer prices in UAH at it, for players who set no rate of their own (ADR 0023).
export type NbuUsdRate = {
    rate: number; // UAH per USD
    date: string; // YYYY-MM-DD, the day the NBU set it for
};
