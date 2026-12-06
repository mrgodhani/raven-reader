# Spec Delta: Proxy support — V1

Status: implemented (2026-12-06). Open questions 1 to 3 were answered with the recommendations given; question 4 (a Test proxy button) stays deferred.

Module id: `proxy` (one capability, so no capability map; see Phase 0 of the spec-driven workflow). Single module, no dependents.

Original specs: `PRODUCT.md` (Settings holds "proxy configuration"; every setting persists), `spec/SPEC-feed-refresh.md`, `spec/SPEC-service-sync.md` and `spec/SPEC-ai-providers.md` (each defers "the proxy" to this spec). This covers only what changes and inherits everything else, including the fetch safety rules in `CLAUDE.md`.

## Objective

A reader on a work or restricted network can send everything Raven fetches through their proxy, from Settings › Proxy, and it works the same with the window open or closed. Today the page exists, saves its values and a keychain password, and nothing reads them: every request connects directly, and the copy in Settings › Feeds & folders and Settings › AI says so.

User: a heavy feed reader behind a corporate HTTP proxy, or on a privacy setup (SOCKS5 over SSH or Tor), on macOS or Linux.

Success means a reader can pick No proxy, System proxy or Manual proxy, and every request Raven makes follows that choice, or fails with a clear coded error. It never quietly goes direct when a proxy was asked for.

## Assumptions (correct me now)

1. "Everything Raven fetches" means two groups, one rule set:
   - **Main-process requests:** feed checks and discovery, full article, sync accounts, AI providers, refresh runs with no window.
   - **Page content the renderer loads:** article images, favicons, podcast audio and video, YouTube embeds.
   Opening a link in the reader's browser is not affected (the existing copy already says so).
2. The existing `Settings.proxy` shape (`mode`, `protocol`, `host`, `port`, `username`, `hasPassword`, `bypass`) and the `proxy.password` keychain secret are kept as they are. No settings migration.
3. The three modes keep their meaning: `none` connects directly, `system` follows the computer's network settings, `manual` uses the entered proxy.
4. `undici` 8.14 (already a dependency) supplies `ProxyAgent` for HTTP/HTTPS proxies and `Socks5ProxyAgent` for SOCKS5. The SOCKS5 agent emits an "experimental" warning, which a plan spike must confirm is acceptable. No new dependency is added.
5. Chromium (the renderer) can't send a username and password to a SOCKS5 proxy. For SOCKS5 with credentials, main-process requests use them and renderer content is **not loaded** (see behaviour 11), rather than going direct.

## Current behaviour

| Area | Today |
| --- | --- |
| Settings page | `ProxySettings.vue` edits `settings.state.proxy` (validated host and port in the UI) and stores the password under the secret `proxy.password`. |
| Persistence | `proxy` is in `Settings`, merged with defaults on load. The password is never in `settings.json`. |
| Main-process fetch | `fetchText` (`src/main/fetch.ts`), the sync transport and the AI transport each build their own undici `Agent` with `guardedLookup`; none reads the proxy setting. |
| Renderer content | Loaded by Chromium's default session, which uses system proxy rules by default, whatever Raven's setting says. |
| Copy | Settings › Feeds & folders: "Sync and the proxy aren't connected yet…". Settings › AI: "AI requests go straight to the provider, without your proxy settings." |
| Refresh with no window | The main process knows the refresh schedule from `settings.json` at startup (`refresh/prefs.ts`), but not the proxy. |

## New behaviour

### Choosing and applying a mode

1. **No proxy:** every request connects directly. Renderer content too, even if the system has a proxy (the session is set to `direct`).
2. **Use system proxy:** each request asks the system which proxy applies (Electron `session.resolveProxy` for the address, in main; Chromium's own system mode for the renderer). A `DIRECT` answer connects directly. If the system names several proxies, Raven tries the first only and says so if it fails (no silent failover to the next, and never to direct).
3. **Manual proxy:** every request not matched by the bypass list goes through the entered protocol, host and port. Username and password are sent when set.
4. **The setting applies at once.** Changing mode or any field takes effect for the next request, with no restart. Requests already in flight finish as they were. The renderer pushes the prefs on load and on every change, the way `stores/refresh.ts` does.
5. **The main process keeps its own copy,** validated on arrival and read from `settings.json` at startup (before a window exists), so a scheduled refresh with the window closed uses the proxy. An invalid saved manual proxy (no host, bad port) counts as **not usable**: see behaviour 9.
6. **The password** is read from the secret store at request time and never cached beyond one proxy agent's lifetime. It never crosses the bridge, appears in a log or an error, or is put in a URL that is logged. Changing or removing it replaces the agent.

### The bypass list

7. **Grammar** (a subset of Chromium's, so both sides agree): comma- or whitespace-separated entries, each one of: an exact host (`feeds.internal`), a suffix (`*.internal.example` or `.internal.example`), an IPv4 or IPv6 literal, or an IPv4 CIDR (`10.0.0.0/8`). A port suffix is not supported in V1. Matching is case-insensitive on the host the request is for, and re-checked at every redirect hop.
8. **Always direct, regardless of mode or list:** `localhost`, loopback addresses, and a feed address the reader typed that is on their own network (the `allowPrivate` path). A proxy can't reach the reader's own machine or LAN. The default list (`localhost, 127.0.0.1`) stays as it is. The bypass field is ignored under No proxy and System proxy (the system has its own list).

### Failures are visible, never silent

9. **Never fall back to direct.** If a proxy is wanted and can't be used, the request fails with a coded error: `proxy-unreachable` (connect refused, timed out, reset), `proxy-auth` (407, or SOCKS5 auth refused), `proxy-config` (manual mode with an unusable host or port, or an unsupported system answer such as a PAC script we can't run). Codes are added to `src/shared/errors.ts` and translated where shown (all 15 catalogs); no sentence crosses the bridge.
10. **Where it shows.** A feed's `last_error` carries the code, so the feed list and Settings › Feeds & folders show it as for any failing feed. A sync account shows it through the existing sync status. An AI action shows it as the failed job's code. The Refresh notice (`?refresh=failed` state) counts it like any other failure. Nothing new is added to the Proxy page for errors in V1.
11. **Renderer content that can't use the proxy is blocked, not loaded directly.** With SOCKS5 plus credentials, or a manual proxy that is unusable, the session proxy is set so that every request fails instead of connecting directly. Images and media show their normal "couldn't load" state. The Proxy page says, in one muted line under the SOCKS5 password field, that images and media can't use a SOCKS5 password (copy to be written, all 15 catalogs).

### What the proxy changes about safety checks

12. **The URL checks stay the same:** http(s) only, no credentials in an address, size caps, timeouts, and the host-name check (`isPrivateHost`) on the address and on every redirect.
13. **The connect-time DNS guard (`guardedLookup`) can't run through a proxy,** because the proxy resolves the name, not Raven. Decision: for a proxied request the host-name check above is the whole check. A name that resolves to a private address is reached from the proxy's network, not the reader's computer, so it can't be used to probe the reader's own network. Direct requests (No proxy, bypassed hosts, DIRECT answers) keep the DNS guard unchanged. A test pins both.
14. **Sync and AI keep their other rules** (single origin, https only, exact host allowlist for AI, no redirects). The proxy only changes how the connection is made. The AI notice in Settings › AI and the Feeds & folders notice are removed or rewritten to match.

### Settings page

15. **Layout stays as built** (radio list, then the Manual fieldset). The design system applies to anything added (`/impeccable` for the one new line in behaviour 11 and a changed description). No new controls in V1.
16. **Description** changes from "feed and sync requests" to cover articles' images and media, AI requests and background refresh, and still says opening articles in the browser isn't affected.
17. **`dev:web`** can't use a proxy: the Proxy page shows a notice that proxy settings need the desktop app, like AI and secrets already do.

## Commands

```bash
npm test                                  # all Vitest tests except database ones
npm run test:db                           # database tests (not touched, must stay green)
npx vitest run src/shared/proxy.test.ts   # one file
npm run typecheck && npm run lint
npx electron-vite build
npm run dev                               # try it against a local proxy (see Testing)
```

## Project structure

```
src/shared/proxy.ts          → pure: validate prefs, parse and match the bypass list, choose route for a URL
src/main/proxy/              → Electron half and wiring (no logic that can live in shared)
  prefs.ts                   → main's copy of the prefs, read at startup, validated on arrival (like refresh/prefs.ts)
  dispatcher.ts              → one function: URL → undici Dispatcher (direct Agent, ProxyAgent, Socks5ProxyAgent), cached per route
  session.ts                 → applies the mode to Chromium's session (setProxy, 'login' event for proxy auth)
  ipc.ts                     → RavenApi.proxy.setPrefs
src/main/fetch.ts            → agentFor → asks the dispatcher chooser; guard rules per behaviour 13
src/main/sync/transport.ts, src/main/ai/transport.ts → same
src/shared/types.ts, src/preload/index.ts, src/main/ipc.ts, src/renderer/src/lib/backend.ts → bridge
src/renderer/src/stores/proxy.ts (or settings.ts) → pushes prefs on load and change
src/renderer/src/components/settings/ProxySettings.vue → dev:web notice, SOCKS5 line, description
src/shared/i18n/catalogs/*.json → new strings in all 15
PRODUCT.md, README.md, CLAUDE.md, this spec → build status and the Architecture section
```

## Code style

Pure first, injected edges, coded errors, no Electron imports in `src/shared` or in anything that can be tested in plain Node.

```ts
// src/shared/proxy.ts
export type Route =
  | { kind: 'direct' }
  | { kind: 'proxy'; protocol: ProxyProtocol; host: string; port: number }
  | { kind: 'blocked'; code: 'proxy-config' }

/** Where a request to `url` goes, given the saved prefs and (for system mode) the system's answer. */
export function routeFor(url: string, prefs: ProxyPrefs, system?: string): Route {
  /* … */
}
```

## Testing strategy

Test-first, Vitest. No test calls a real proxy or the network.

- **Unit (`src/shared/proxy.test.ts`):** prefs validation and repair; bypass grammar (exact, suffix, IPv4/IPv6, CIDR, case, bad entries ignored); `routeFor` for every mode, the always-direct hosts, system-mode strings (`DIRECT`, `PROXY h:p`, `SOCKS5 h:p`, several, PAC-only), blocked on bad config.
- **Main-process (`// @vitest-environment node`):** a local `http` server acts as an HTTP proxy (CONNECT and absolute-URI GET) and a tiny SOCKS5 server for the SOCKS5 path. Through them: `fetchText`, the sync transport and the AI transport reach a fake origin via the proxy; 407 gives `proxy-auth`; a closed port gives `proxy-unreachable`; a bypassed host connects directly; a redirect to a bypassed host switches route; the password reaches the proxy as `Proxy-Authorization` and appears in no log or error text. A test pins behaviour 13 (DNS guard kept for direct, host-name check for proxied).
- **Session wiring:** `session.ts` takes an injected session-like object, so tests assert the `setProxy` config for each mode, the `login` handler answering only proxy challenges for the configured proxy, and the blocked state for behaviour 11.
- **Bridge:** `setPrefs` validates and rebuilds its argument from known fields; a hostile value is repaired, not stored; the password is never in a prefs object.
- **Renderer:** component test for the SOCKS5 line and the `dev:web` notice; `i18n.arch.test.ts` and `catalogs.test.ts` pass with the new strings; `stores` test that prefs are pushed on load and on change.
- **Not covered by automation:** real corporate proxies, PAC scripts and the system proxy on a real desktop. A manual check against a local proxy (for example `tinyproxy`, and `ssh -D` for SOCKS5) is recorded in the plan's Results.

## Boundaries

- Always: keep every request path (`fetchText`, sync, AI) going through the one dispatcher chooser; keep the password in the keychain only; return codes, never provider or proxy text; write English first and all 14 other catalogs in the same change; update `PRODUCT.md`'s build status.
- Ask first: adding a dependency (for example a PAC evaluator or a SOCKS library); changing the `Settings.proxy` shape; proxying the refresh worker window (it has no network by design); anything that makes a request fall back to direct.
- Never: send a request direct when the reader chose a proxy and it failed; log or return the proxy password or a URL carrying it; weaken `isSafeExternalUrl`, the size caps or the direct-path DNS guard; skip or loosen a test to get green.

## Success criteria

1. Under Manual HTTP, HTTPS and SOCKS5 proxies, a feed check, discovery, full article, a Feedbin sync and an AI request each reach a fake origin through the proxy (main-process tests, per transport).
2. Under System proxy, the address-specific answer from the system decides the route, and `DIRECT` connects directly.
3. Under No proxy, no request uses a proxy, including renderer content on a computer whose system has one.
4. A host in the bypass list, a loopback address, and a typed local-network feed connect directly, also after a redirect.
5. A refused, timed-out or reset proxy gives `proxy-unreachable`; a 407 or SOCKS5 auth refusal gives `proxy-auth`; an unusable manual config gives `proxy-config`. In none of them does a direct connection happen (asserted by the fake origin seeing no request).
6. The password is read from the keychain at request time, sent as proxy credentials, and absent from settings, bridge messages, logs and error text (asserted).
7. A scheduled refresh with no window uses the saved proxy right after launch (main reads `settings.json` at startup).
8. Changing mode or a field applies to the next request with no restart; requests in flight are not cut.
9. Renderer content follows the same mode (session config asserted per mode); for SOCKS5 with credentials it is blocked, and the page says why.
10. `dev:web` shows the desktop-only notice; nothing throws without a bridge.
11. The two old "proxy isn't connected" notices are gone or true; `PRODUCT.md`, `README.md` and `CLAUDE.md` describe the proxy; all 15 catalogs are complete.
12. `npm test`, `npm run test:db`, `npm run typecheck`, `npm run lint` and `npx electron-vite build` pass.

## Out of scope (deferred)

- **A "Test proxy" button** (one request through the proxy, with the coded result): useful, but needs a neutral target host, and Raven has no hosted service. Candidate for V2.
- **PAC scripts and WPAD** under System proxy: Raven reads the system's answer for a URL; if the system only offers a PAC file Chromium can't resolve for us, the result is `proxy-config`.
- **Failover across several system proxies**, proxy chaining, per-feed or per-account proxies.
- **Port suffixes in the bypass list**, and IPv6 CIDR.
- **Proxying the hidden refresh worker window:** it has no network by design.
- **SOCKS5 with credentials for renderer content:** needs an in-process relay or fetching media through main; deferred.
- **A client certificate or a custom CA for the proxy** (TLS-inspecting corporate proxies): deferred; relies on the system's trust store for now.

## Open questions

1. **Proxied requests and the private-address check (behaviour 13).** I recommend the host-name check only, since the proxy resolves the name. The alternative is to also resolve locally for the check, which keeps today's protection but leaks a DNS lookup and fails for readers whose local DNS can't resolve public names (the usual reason for a proxy). Are you happy with my recommendation?
2. **Blocking vs. loading renderer content for SOCKS5 with credentials (behaviour 11).** I recommend blocking, to honour "never go direct". Is that right, or should those images load directly with a warning?
3. **Always-direct local addresses (behaviour 8).** Should a typed local-network feed really bypass a manual proxy, or do you want the proxy used for it too?
4. **Is a "Test proxy" button wanted in V1** despite the target-host problem? Currently deferred.
