# Privacy policy

Effective 30 December 2026. This policy is also at https://ravenreader.app/privacy.

Raven Reader keeps your library on your computer. There is no Raven account, and we don’t receive your feeds, articles or reading history.

The app connects to the internet to fetch your feeds, to use the services you set up, and to check for updates. AI features are off unless you turn them on.

## Who we are

Raven Reader is published by Meet Godhani, an individual developer in Ontario, Canada (“we”, “us”), who is responsible for this policy. The policy covers the Raven Reader app and this website, ravenreader.app. For any privacy question or request, write to [contact@ravenreader.app](mailto:contact@ravenreader.app).

## What stays on your computer

- **Your library:** feeds, folders, articles, what you have read and starred, and any saved summaries and briefings.
- **Your settings,** and audio made by Listen.
- **Passwords and API keys,** encrypted with your operating system’s secure storage. If your system can’t encrypt them, Raven Reader won’t save them.

The app has no analytics, advertising or tracking of its own, and it doesn’t send us crash reports.

## What the app connects to

Every service below can see your IP address, as with any internet connection. Each handles information under its own privacy policy, and may do so outside Canada.

| Connection       | When                                              | Your control                             |
| ---------------- | ------------------------------------------------- | ---------------------------------------- |
| Sites you follow | On your refresh schedule, and as you read         | Settings › Refresh, or remove the feed   |
| Video players    | When you press play                               | Nothing loads from the player until then |
| Sync services    | On your refresh schedule, and as you make changes | Off until you add an account             |
| AI providers     | When you use an AI feature or set one up          | Off until you turn it on                 |
| GitHub updates   | After launch and every 6 hours (macOS and Linux)  | Settings › About                         |

- **Sites you follow.** The app requests feeds from their publishers. When you open an article, it can load images and media from the publisher or the hosts it uses, so they may be able to tell it was opened. Site icons and thumbnails load the same way. Feed requests identify the app as Raven Reader, and a publisher can infer that you follow its feed. Full article requests that article’s web page.
- **Apple.** If you paste an Apple Podcasts link, the app asks Apple’s public directory for that show’s feed.
- **YouTube and Vimeo.** Channels you follow, and their thumbnails, load from these services. Their video players load only when you press play. Raven Reader uses YouTube API Services to play YouTube videos, so [YouTube’s Terms of Service](https://www.youtube.com/t/terms) and [Google’s Privacy Policy](https://policies.google.com/privacy) apply when you watch one.
- **Sync services you add.** If you connect Feedbin, Miniflux or FreshRSS, the app signs in with the details you gave it, downloads your subscriptions and articles, and sends back your changes, such as what you have read or starred.
- **GitHub.** The macOS and Linux versions ask GitHub for new releases shortly after they start and every 6 hours. You can turn this off in Settings › About. In version 2.5.0 and earlier, the macOS and AppImage versions also send GitHub a random ID created on your computer. It isn’t linked to your name or library, we don’t receive it, and later versions don’t send it. The Microsoft Store version is updated by Microsoft and doesn’t check GitHub.
- **A proxy, if you set one.** Whoever runs it can see the connections that pass through it. Sync services are contacted directly.

## AI features

AI is off until you turn it on and either add your own API key for Anthropic, Google, OpenAI, OpenRouter or Ollama Cloud, or choose Ollama on your own computer. Your key goes only to the provider it belongs to: when you save or test it, list models, or use a feature. Articles are sent only when you ask for one of these:

- **Catch up** sends the titles, feed names, dates and short excerpts of up to 100 of your newest unread articles.
- **Summarise** sends the title, feed name and text of the article you chose.
- **Listen** sends the title and text of the article you chose, up to 10,000 characters, to Google Gemini.

With Ollama on your own computer, the app sends articles only to an address on that computer, and refuses models that run on Ollama’s servers. It can’t see what happens after that: if another program answers at that address, or you forward it to another machine, the articles go there.

Other requests go straight to the provider and not through us. The provider’s terms apply, and some free plans may use what you send to improve their models.

## This website

This website has no analytics or advertising, and no forms or accounts. Cloudflare and Netlify deliver it, and process technical information such as your IP address, browser and the page requested to run and protect it. They may show us logs or traffic totals. Your browser also asks GitHub for the latest version number, and keeps small technical details, such as your scroll position, until you close the tab.

## When you contact us

If you email us, we receive your address and whatever you write. We use it only to reply and to keep a record of the request, and delete it when we no longer need it. Issues you open on GitHub are public, so please don’t put private information in them.

## Sharing

We don’t sell personal information. We share what we hold only with the providers that run this website and our email, or when the law requires it.

## Deleting your data

You can delete feeds, accounts and keys in the app. To remove everything:

- **Windows:** uninstall the app. Windows deletes its data at the same time.
- **macOS:** after uninstalling, delete `~/Library/Application Support/Raven Reader`.
- **Linux (AppImage and .deb):** after uninstalling, delete `~/.config/Raven Reader`.
- **Linux (snap):** run `snap remove --purge raven-reader`, which removes the app and its data.

Anything already sent to a sync service or AI provider stays with them until you delete it there.

## Your rights

You can ask what personal information we hold about you, and ask us to correct or delete it. This will usually be only the messages you have sent us; we can’t see or retrieve anything in your library. If you aren’t satisfied with our answer, you can contact the [Office of the Privacy Commissioner of Canada](https://www.priv.gc.ca/) or the privacy regulator where you live.

## Children

Raven Reader isn’t directed at children under 13, and we don’t knowingly collect their personal information.

## Changes

If this policy changes, we will update this page and its effective date, and describe important changes in the app’s release notes.
