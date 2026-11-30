export const randomToken = (bytes = 32) =>
    Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString(
        'base64url'
    );

// What a session is stored by, so the database never holds a token a stolen copy could sign in with.
export const tokenHash = (token: string) =>
    new Bun.CryptoHasher('sha256').update(token).digest('hex');

export const codeChallenge = (verifier: string) =>
    Buffer.from(
        new Bun.CryptoHasher('sha256').update(verifier).digest()
    ).toString('base64url');
