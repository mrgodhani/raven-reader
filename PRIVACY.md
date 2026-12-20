# Privacy policy

Raven Reader is a feed reader that keeps your library on your computer. It has no account with its author, and nothing about you or your reading is sent to Raven Reader’s author. The app only connects to the internet to do what you ask: fetch the feeds and pages you subscribe to, talk to a sync server or AI provider you set up yourself, and (outside the Microsoft Store) check GitHub for a new version.

## What Raven Reader connects to, and why

Raven Reader connects to the places below, and only while you use the feature that needs them.

**The sites you subscribe to.** When you add a feed, and when it refreshes, Raven Reader requests the feed (and, to find a feed, the page address you pasted and a few likely feed addresses on that site) from that site’s server. If you press Full article, it requests that article’s page. Articles can show images, audio and video from the site that published them, and each feed’s small site icon is loaded from the site itself; those are loaded directly from the publisher’s servers or, for embedded videos, from YouTube’s privacy-enhanced player (youtube-nocookie.com) or Vimeo’s player. Like any website, these servers can see your internet address and that your computer asked for the file. Raven Reader sends its own name and version (“RavenReader/1.0”) with these requests, or a standard browser identifier for pages. It sends no account details to these sites.

**Sync servers you add yourself.** If you add a Feedbin, Miniflux or FreshRSS account, Raven Reader talks to that service (Feedbin’s own server, or the server address you typed). It signs in with the credentials you gave it, downloads your subscriptions, folders and articles, and sends back which articles you have read or starred. Raven Reader never contacts an account’s server except to sync that account. That service’s own privacy policy covers what it does with your data.

**AI providers, only if you turn AI on.** AI features are off until you switch them on in Settings and save your own API key for Claude (Anthropic), Gemini (Google), OpenAI or OpenRouter. Nothing is sent to a provider until you ask for something:

- Catch up sends the titles, feed names, dates and short excerpts of your newest unread articles.
- Summarise sends the title, feed name and text of the article you chose.
- Listen sends the text of the article you chose (up to 10,000 characters) to Gemini, to turn it into speech. The audio it gets back is kept on your computer so a replay sends nothing.
- Choosing a model, or testing your key, sends your key to that provider to list its models or check it works.

Your key is sent only to the provider you chose. That provider’s own terms and privacy policy apply to what you send it, and any charges are between you and the provider.

**GitHub, for update checks (macOS and Linux downloads only).** The macOS and Linux versions ask GitHub for the latest Raven Reader release when they start and every 6 hours, unless you turn that off in Settings › About. Nothing about you or your library is sent, though GitHub, like any server, can see your internet address. The Microsoft Store version never checks GitHub: the Store keeps it up to date.

**A proxy, if you set one.** If you choose a proxy in Settings › Proxy (manual, or your system’s), Raven Reader’s requests to feeds, pages and AI providers go through it, so whoever runs it can see them. Sync servers you added yourself are contacted directly, not through the proxy.

Links you open (for example a story’s original page) open in your own web browser, which is then subject to that site’s and your browser’s privacy practices.

## What stays on your computer

- **Your library**: feeds, folders, articles, read and starred state, and any saved summaries and briefings, live in a database on your computer.
- **Your settings**: stored in a file on your computer.
- **Passwords and API keys**: encrypted with your operating system’s secure storage and never written as plain text. If a system cannot encrypt them (for example a Linux desktop without a keychain), Raven Reader refuses to save them rather than store them unprotected.

## What Raven Reader doesn’t do

- It has no analytics, tracking, advertising or telemetry, and it doesn’t send crash reports anywhere. We looked for these and the app contains none.
- It has no account, sign-in or registration with Raven Reader’s author.
- It doesn’t sell or share your data, because it never receives it.

## Removing your data

The Microsoft Store version keeps your library, settings and encrypted keys in the app’s own storage, which Windows deletes when you uninstall it.

The macOS and Linux versions keep them in a folder named “Raven Reader”, which uninstalling the app leaves in place. Delete that folder to remove them:

- macOS: `~/Library/Application Support/Raven Reader`
- Linux: `~/.config/Raven Reader`

Anything you sent to a sync service or AI provider stays with them; remove it there.

## Contact

Questions or concerns about privacy: open an issue at https://github.com/mrgodhani/raven-reader/issues.

Last updated: 20 December 2026
