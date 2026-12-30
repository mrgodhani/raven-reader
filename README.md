<div align="center">

<img src="docs/raven-mark.svg" alt="Raven Reader" width="84" height="86">

# Raven Reader

**A calm, local-first desktop reader for RSS, podcasts and YouTube.**<br>
Your feeds live on your computer. Sync is bring-your-own. AI is optional, off by default, and runs on your own key or on your own computer.

[![CI](https://github.com/mrgodhani/raven-reader/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/mrgodhani/raven-reader/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/mrgodhani/raven-reader?color=2f6feb)](https://github.com/mrgodhani/raven-reader/releases/latest)
![Platforms](https://img.shields.io/badge/macOS%20%C2%B7%20Linux-supported-1b1b1f)
![Languages](https://img.shields.io/badge/interface-15%20languages-2f6feb)

[**Download**](https://github.com/mrgodhani/raven-reader/releases/latest) · [Features](#features) · [Run from source](docs/development.md#run-it-from-source) · [Product notes](PRODUCT.md)

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/reader-dark.png">
  <img src="docs/screenshots/reader-light.png" alt="Raven Reader's three panes: sources, article list and reading pane" width="900">
</picture>

</div>

## Why Raven

Most readers want an account, a subscription or a server. Raven wants a window.
Add a site, and Raven finds its feeds. Read, listen and watch in one reading pane. Clear a few hundred unread items quickly, then settle into a single article with nothing else competing for your attention.

- **Local-first.** Subscriptions, reading state and favourites are stored in SQLite on your machine. No Raven account, no Raven server.
- **Built for volume.** Articles load a page at a time, so the list, counts and search are designed for around 50,000 articles.
- **Private by default.** Passwords and API keys go in the system keychain and are never written as plain text. AI is off until you turn it on.

## Features

### Read

- **One calm three-pane window.** Sources, article list and reading pane, all resizable. Light and a true midnight-black dark theme.
- **Articles, podcasts and video in the same pane.** Podcasts play in the episode view, YouTube videos play inline, and direct video files use a native player.
- **Full article on demand.** Fetch the article's own page, extract the text and keep it for offline reading.
- **Code blocks done right.** Coloured by language, from the publisher's label or a careful guess, each with a Copy button.
- **Reading aids.** Bionic reading per article and adjustable font size, one click from the toolbar.
- **Search** across everything, with thumbnails, excerpts and relative times in the list.

### Subscribe

- **Smart discovery.** Paste `vox.com`, a `feed:` link, a YouTube channel or an Apple Podcasts link and Raven finds every feed, checks each one and lets you subscribe to several at once.
- **Every format.** RSS 0.9x/1.0/2.0, RDF, Atom and JSON Feed, including sloppy XML.
- **Folders and bulk edits.** Organise, move, edit and delete in Settings.
- **OPML import and export**, with a preview before anything is added.
- **Background refresh.** On a schedule (an interval or a cron expression), at launch, or on demand. It keeps going from the menu bar or tray with the window closed, and honours `ETag` and `Last-Modified` so unchanged feeds aren't downloaded again.

### Sync with what you already use

Bring your own **Feedbin**, **Miniflux** or **FreshRSS** account, or several. Read state and favourites sync both ways, changes made offline are kept until the service accepts them, and each account has its own library with a Slack-style switcher. Self-hosted servers are https only.

### AI, only when you ask

Off until you switch it on in Settings › AI, then on your own key for **Claude, Gemini, OpenAI, OpenRouter or Ollama Cloud**, or with no key on a model on your computer through **Ollama** (0.30 or later). Models are listed live from the provider, and Raven hardcodes none. Nothing is sent until you press a button, and Settings says what is sent where.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/catch-up.png" alt="Catch up: a topic-grouped briefing of unread articles, each point linked to its sources"></td>
<td width="50%"><img src="docs/screenshots/summary.png" alt="Summarise: a short summary above the article, naming the model that wrote it"></td>
</tr>
<tr>
<td valign="top"><b>Catch up.</b> A briefing of your newest unread articles, grouped by topic, with every point linked to its articles, a list of what it didn't cover, and a button to mark exactly the covered articles read.</td>
<td valign="top"><b>Summarise.</b> A short summary above the article. It names the model, is saved with the article and is there when you reopen it.</td>
</tr>
</table>

### Make it yours

- **15 interface languages:** English, Català, Deutsch, Español, Français, Italiano, Nederlands, Polski, Português (Brasil), Türkçe, Русский, العربية (right to left), 日本語, 简体中文 and 繁體中文. The translations are drafts awaiting native review.
- **Proxy support** for everything Raven fetches: HTTP, HTTPS or SOCKS5, or the system proxy. If a proxy is wanted and can't be used, requests fail. They never quietly go direct.
- **Auto-update** from GitHub Releases on macOS and the AppImage; `.deb` and snap installs are pointed to the release page.
- **Every setting persists**, including pane widths and the account you last had open.

## Install

Download the latest macOS or Linux build from [**Releases**](https://github.com/mrgodhani/raven-reader/releases/latest):

| Platform | Files                                                                   |
| -------- | ----------------------------------------------------------------------- |
| macOS    | `.dmg` and `.zip`, Apple silicon and Intel                              |
| Linux    | `.AppImage`, `.deb` (x64 and arm64), snap (x64, also on the Snap Store) |

**Windows** (Windows 10 version 1809 or later, and Windows 11; x64 and arm64) is distributed through the Microsoft Store only, so there is no Windows installer on Releases. The Store installs Raven Reader and keeps it up to date. The Store listing comes with the first certified release; until then there is nothing to install on Windows, and the packages haven't yet been run on real Windows hardware.

### Still on version 1?

Version 1 (1.0.80 and earlier) is no longer maintained and gets no fixes, including security fixes. Please move to the latest version by hand rather than relying on version 1’s built-in updater:

1. In version 1, export your feeds as OPML.
2. Quit version 1 and remove it. On Linux, delete the old `.AppImage` file.
3. Install the latest version from [Releases](https://github.com/mrgodhani/raven-reader/releases/latest).
4. Import the OPML file in Settings › Import & export.

## Status

Raven 2 is a rewrite and is new. Feed discovery, refresh, full article, OPML, the proxy and the AI features are built and covered by tests. Sync with Feedbin, Miniflux and FreshRSS, the proxy against real corporate and SOCKS5 proxies, the AI features with real keys, and in-place updates between real builds have not yet been checked against live services; [PRODUCT.md](PRODUCT.md) tracks exactly what has and hasn't. Expect rough edges and please [open an issue](https://github.com/mrgodhani/raven-reader/issues). Raven 2 doesn't read data from the earlier app: move your feeds with OPML export and import.

## Built with

Electron (electron-vite), Vue 3, TypeScript, Pinia, Tailwind CSS v4, shadcn-vue on reka-ui, SQLite (better-sqlite3 and Drizzle), undici, highlight.js and Mozilla Readability.

## Development

Want to contribute? Start with [CONTRIBUTING.md](CONTRIBUTING.md).

- [Development](docs/development.md): run it from source, the checks CI runs, commit messages and where things live.
- [Releasing](docs/releasing.md): how a version is built, signed and published.
- [PRODUCT.md](PRODUCT.md) is product truth, [DESIGN.md](DESIGN.md) the design system, and [CLAUDE.md](CLAUDE.md) the architecture notes.

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Privacy

What Raven Reader connects to, and what stays on your computer: [PRIVACY.md](PRIVACY.md).

## License

Raven Reader is released under the [MIT License](LICENSE).
