# Implementation Plan: Proxy support

Source spec: `spec/SPEC-proxy.md` (proposed; its open questions are answered with the spec's own recommendations, see Decisions). Tasks are tracked in `tasks/todo-proxy.md`.

## Overview

`Settings › Proxy` already saves its values and a keychain password; nothing reads them. This makes every request follow the choice: main-process requests (`fetchText`, sync transport, AI transport, refresh with no window) through undici `ProxyAgent` / `Socks5ProxyAgent`, and renderer content (images, media, embeds) through Chromium's session proxy. A wanted proxy that can't be used fails with a coded error and never falls back to direct.

## Decisions (answers to the spec's open questions)

1. Proxied requests keep the host-name check only; the DNS guard stays on direct requests (behaviour 13).
2. SOCKS5 with credentials: renderer content is blocked, not loaded directly (behaviour 11).
3. A typed local-network feed, `localhost` and loopback always connect directly (behaviour 8).
4. No "Test proxy" button in V1.

## Architecture Decisions

- **Pure core in `src/shared/proxy.ts`.** Prefs repair, bypass grammar, system-answer parsing and `routeFor(url, prefs, system?)` have no Electron or Node imports, so one test file pins every rule. Both processes can use it (the renderer for nothing yet; main for routing; `session.ts` for Chromium rules).
- **One chooser, three callers.** `src/main/proxy/router.ts` exposes `choose(url, direct)`: the caller passes its own direct dispatcher factory (each transport keeps its own timeouts and DNS guard); the router returns that, a cached `ProxyAgent` / `Socks5ProxyAgent`, or throws a coded `proxy-config`. It is a module singleton (`useProxyRouter`) because transports are built in many places; the default router is "direct", so tests and `dev:web`-free code paths are unchanged until `index.ts` installs the real one. Transports given an explicit `dispatcher` (tests, `MockAgent`) skip it.
- **Chosen per request and per redirect hop**, so a redirect into the bypass list switches route, and system mode can answer per address (`session.resolveProxy`, injected).
- **Error mapping is data-driven.** `proxyErrorCode(error)` (main/proxy/errors.ts) turns undici's tunnel failures into `proxy-auth` (407, SOCKS5 auth refusal) or `proxy-unreachable` (refused, reset, timed out connecting to the proxy). Callers apply it only when the route was a proxy.
- **Prefs flow like refresh prefs.** Renderer pushes on load and change (`stores/proxy.ts`, plain data); main validates (`repairProxyPrefs`), keeps its own copy, reads `settings.json` at startup, and drops cached agents on every push. Saving or removing the password also pushes, because `hasPassword` may not change.
- **Chromium session** (`session.ts`) takes an injected session-like object: `direct`, `system`, `fixed_servers` (manual) or an always-failing fixed server for the blocked state. A `login` handler answers only proxy challenges for the configured proxy.
- **No new dependency.** `Socks5ProxyAgent` is experimental in undici; its one-time process warning is acceptable (spike in task 2).

## Dependency graph

```
shared/proxy.ts + error codes
   ├── main/proxy/router.ts (+errors, prefs)
   │      ├── fetch.ts ─┐
   │      ├── sync/transport.ts ─┼── bridge + store (setPrefs) ── UI + copy
   │      └── ai/transport.ts ──┘
   └── main/proxy/session.ts ────────────────────────┘
```

## Task List

See `tasks/todo-proxy.md` (9 tasks, 3 checkpoints).

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| `Socks5ProxyAgent` is experimental and may misbehave | High | Task 2 is a spike with a real in-test SOCKS5 server before anything builds on it; stop and report if it fails |
| A failure path silently goes direct | High | Every route test asserts the fake origin saw no connection when the proxy was down |
| Password leaks into an error or log | High | Error mapping returns codes only; a test greps thrown/returned text and console output for the password |
| System mode `resolveProxy` answers PAC-only or several proxies | Med | First entry only; unsupported gives `proxy-config` |
| Chromium and undici disagree on bypass grammar | Med | The grammar is the shared subset; session rules are generated from the same parsed list |
| Cached agents keep an old password | Med | Cache is cleared on every `setPrefs`; password changes push prefs |

## Results

Automated (2026-12-06): `npm test` 2896 passed, `npm run test:db` 289 passed, typecheck, lint and `npx electron-vite build` clean.

Through real local proxies (no mocks of undici), per transport: `fetchText`, the sync transport and the AI transport reach a fake origin via an HTTP proxy and, for the first two, a SOCKS5 proxy; the AI transport is checked up to the CONNECT / SOCKS target (`api.anthropic.com:443`) because its hosts are https-only. A wrong password gives `proxy-auth` (HTTP 407 and SOCKS5 auth refused), a closed port `proxy-unreachable`, an unusable manual config `proxy-config`, and in every failure the fake origin saw no request. The password reaches the proxy as credentials and appears in no thrown value, result or log asserted.

Checked in real Electron (headless, Chromium’s own `resolveProxy`): the generated `fixed_servers` rules and bypass list behave as the shared grammar says (exact host, `*.suffix` subdomains only, CIDR, `localhost` always direct), and the blocked config sends everything but localhost to an unresolvable proxy.

Spike: `Socks5ProxyAgent` works; undici prints one `ExperimentalWarning` per process on first use. No dependency was added.

Findings that changed the plan: for plain `http://` targets undici sends an absolute-URI request to the proxy rather than CONNECT, so the test proxy handles both; redirect hops re-choose the route (asserted).

Not checked, and needs a person: a real corporate proxy, TLS-inspecting proxies, PAC-only System answers, the System proxy on a real desktop (GNOME / KDE settings), `ssh -D` SOCKS5, and the packaged app. Manual check to run: start `tinyproxy` (HTTP) and `ssh -D 1080 host` (SOCKS5), set each in Settings › Proxy, add a feed, open an article with images, press Refresh, and confirm the proxy's log shows the traffic; then stop the proxy and confirm feeds fail with the proxy message rather than loading.
