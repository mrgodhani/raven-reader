# Security model: the app's origin, permissions, the bridge and the binary

Moved out of `CLAUDE.md`, which keeps the rules most tasks need. Sections named in bold (**Persistence**, **Connections**, …) are in the files listed there.

**The app's origin** (`src/main/appUrl.ts`, `src/main/appProtocol.ts`).

- A packaged build serves its two pages, `index.html` and `refresh-worker.html`, from `app://raven/`, a privileged standard scheme registered in `index.ts` and answered by `protocol.handle` in the default session and in the refresh worker's partition. Nothing loads from `file://`.
- `appProtocol.ts` serves only files inside `out/renderer`: a path that leaves it (including encoded traversal) and any host other than `raven` are refused. Each answer carries a MIME type from the file's extension and `X-Content-Type-Options: nosniff`.
- The development build still loads the electron-vite dev server, and that server's origin stands in for `APP_ORIGIN` wherever main compares origins.

**Permissions** (`src/main/permissions.ts`). Denied unless listed. The app's origin may have `clipboard-sanitized-write` and `fullscreen`; the YouTube-nocookie and Vimeo player frames (`EMBED_ORIGINS`) may have `fullscreen` only. The refresh worker's session and the updater's session are granted nothing. Both the request handler and the check handler are set, so a permission isn't granted by default. Article images and media on a LAN or loopback host still load from `app://raven` without any local-network permission (checked against a production build on 2026-12-20), so none is granted.

**Navigation** (`src/main/navigation.ts`, wired in `index.ts`).

- `will-navigate` (top frame): stays on the app's origin; an `http(s)` or `mailto:` address opens in the system browser or mail app; anything else is refused.
- `will-redirect` (top frame): a redirect may only land on the app's origin.
- `will-frame-navigate` (subframes): a frame may navigate only within the embed origins.

**The sender guard** (`src/main/bridge/trust.ts`). Every bridge channel, each `registerCapability` one and each `library:*` one, is registered on `bridgeIpc`, which is `ipcMain` wrapped by `guardIpc`. A call is answered only when its frame is on the app's origin, is the top frame and belongs to a main window; any other call is refused with a fixed error that names neither the channel nor the arguments. `registerIpc` takes the guarded ipc as its first argument. The refresh worker has its own channels and is not a main window.

**Secrets and where they go** (`src/main/secretBinding.ts`). See Secret scopes under Persistence in `data.md`. A saved sync secret is used only for the server it was verified for, and the proxy password only for the proxy it was saved for.

**Content Security Policy.** The page ships with `connect-src 'self'`: the renderer reaches the network only through the main process. `vite.csp.ts` (`devCsp`, `apply: 'serve'`) adds `ws: http://localhost:*` under the dev server only (`npm run dev` and `dev:web`), for hot reload; a build never has them. `scripts/viteCsp.test.ts` checks both.

**Electron fuses** (`electron-builder.yml`, `electronFuses`). In the packaged binary: `runAsNode` off, `NODE_OPTIONS` off, `--inspect` off, embedded asar integrity validation on, only the app's own asar loaded, and `file://` extra privileges off. The macOS entitlement `allow-dyld-environment-variables` is removed (`build/entitlements.mac.plist`). What follows:

- The packaged binary can't be run as Node (`ELECTRON_RUN_AS_NODE` does nothing).
- It ignores `NODE_OPTIONS` and `NODE_EXTRA_CA_CERTS`, so a corporate root certificate can't be added through that variable.
- `--inspect` doesn't attach to it. Chromium's `--remote-debugging-port` still works for the renderer.
- `npm run test:db` is unaffected: it runs under the unpackaged Electron in `node_modules`, whose fuses are not flipped.

**Plain http.** AI requests to hosted providers are https only, to a fixed list of hosts. The one exception is Ollama on this computer (`src/main/ai/localTransport.ts`): plain http, always direct, to loopback addresses and four fixed paths only. It carries no key. The hosted transport can't reach this computer, and this one can't leave it (`ai.md`, **Ollama**).
