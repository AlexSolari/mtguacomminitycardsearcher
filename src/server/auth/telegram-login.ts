import { ShopClient } from '@/server/outbound/shop-client';
import { IdTokenError, Jwks, verifyIdToken } from '@/server/auth/id-token';

// "Log in with Telegram" over OpenID Connect: the authorization code flow with PKCE, done by the server
// (https://core.telegram.org/bots/telegram-login). The bot is set up in @BotFather → Login Widget, which gives the
// client ID and secret and takes the allowed redirect URL (<public URL>/api/auth/callback).

export const TELEGRAM_OAUTH = 'https://oauth.telegram.org';

export type TelegramLoginConfig = {
    clientId: string; // the bot's id, also the ID token's audience
    clientSecret: string;
    redirectUri: string;
};

// Who signed in. `username` is null for a Telegram account without one; such users can't be contacted
// through a link, so they're turned away.
export type TelegramIdentity = {
    telegramId: number;
    username: string | null;
    displayName: string;
    photoUrl: string | null; // the profile photo, shown to the user only (ADR 0017)
};

// The `picture` claim's limits: an https link of reasonable length, else none. Telegram signs the token, so this
// only guards the <img> it ends up in against a claim we don't expect.
const MAX_PHOTO_URL = 1000;

export function publicOrigin(
    env: Record<string, string | undefined> = process.env
): string {
    return (
        env.PUBLIC_URL ??
        (env.RAILWAY_PUBLIC_DOMAIN
            ? `https://${env.RAILWAY_PUBLIC_DOMAIN}`
            : `http://localhost:${env.PORT ?? 3000}`)
    );
}

export function telegramLoginConfig(
    env: Record<string, string | undefined> = process.env
): TelegramLoginConfig | null {
    const {
        TELEGRAM_CLIENT_ID: clientId,
        TELEGRAM_CLIENT_SECRET: clientSecret
    } = env;
    if (!clientId || !clientSecret) return null;
    return {
        clientId,
        clientSecret,
        redirectUri: new URL('/api/auth/callback', publicOrigin(env)).href
    };
}

type TokenResponse = { id_token?: unknown };

export class TelegramLogin {
    constructor(
        private readonly config: TelegramLoginConfig,
        private readonly client = new ShopClient(TELEGRAM_OAUTH),
        private readonly jwks = new Jwks(client, '/.well-known/jwks.json')
    ) {}

    // Where to send the user's browser. Only the profile is asked for (ADR 0007).
    authorizeUrl(state: string, codeChallenge: string): string {
        return this.client.url('/auth', {
            client_id: this.config.clientId,
            redirect_uri: this.config.redirectUri,
            response_type: 'code',
            scope: 'openid profile',
            state,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256'
        });
    }

    async identify(
        code: string,
        codeVerifier: string,
        now = Date.now()
    ): Promise<TelegramIdentity> {
        const { clientId, clientSecret, redirectUri } = this.config;
        const answer = await this.client.fetchJson<TokenResponse>(
            this.client.url('/token'),
            {
                method: 'POST',
                headers: {
                    Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                body: new URLSearchParams({
                    grant_type: 'authorization_code',
                    code,
                    redirect_uri: redirectUri,
                    client_id: clientId,
                    code_verifier: codeVerifier
                })
            }
        );
        if (typeof answer?.id_token !== 'string')
            throw new IdTokenError('no ID token in the answer');
        const claims = await verifyIdToken(
            answer.id_token,
            (kid) => this.jwks.get(kid),
            { issuer: TELEGRAM_OAUTH, audience: clientId },
            now
        );
        return identity(claims);
    }
}

// Telegram's user id is the `id` claim, not `sub`: a number or a string of digits (ADR 0007).
function identity(claims: Record<string, unknown>): TelegramIdentity {
    const { id } = claims;
    const telegramId =
        typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id;
    if (typeof telegramId !== 'number' || !Number.isSafeInteger(telegramId))
        // the claims' names (never their values) show where the id went
        throw new IdTokenError(
            `no user id in the token (id: ${typeof id}; claims: ${Object.keys(claims).sort().join(', ')})`
        );
    const text = (v: unknown) =>
        typeof v === 'string' && v.trim() ? v.trim() : null;
    const username = text(claims.preferred_username)?.replace(/^@/, '') || null;
    const fullName = [claims.given_name, claims.family_name]
        .map(text)
        .filter(Boolean)
        .join(' ');
    return {
        telegramId,
        username,
        displayName:
            text(claims.name) ?? (fullName || username || String(telegramId)),
        photoUrl: photoUrl(text(claims.picture))
    };
}

function photoUrl(value: string | null): string | null {
    if (!value || value.length > MAX_PHOTO_URL || !URL.canParse(value))
        return null;
    return new URL(value).protocol === 'https:' ? value : null;
}
