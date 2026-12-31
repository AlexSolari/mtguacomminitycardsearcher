// GET /robots.txt. A shared search (/?q=…) starts a real one when it's opened, so a crawler that runs scripts would
// send requests to every shop: crawlers get the main page only. The account pages show them nothing.
// Chats' preview bots only read the page's og: tags and run no scripts, so shared links keep their previews.
export const ROBOTS_TXT = `User-agent: *
Disallow: /?
Disallow: /api/
Disallow: /admin
Disallow: /lists
Disallow: /watches
Disallow: /stats

User-agent: TelegramBot
User-agent: Twitterbot
User-agent: facebookexternalhit
User-agent: WhatsApp
User-agent: Viber
User-agent: Discordbot
User-agent: Slackbot-LinkExpanding
Disallow: /api/
`;
