# Tasks: Proxy support (plan in `tasks/plan-proxy.md`)

## Phase 1: Foundation

- [x] **Task 1: Pure proxy rules and error codes** (M)
  - Acceptance: `src/shared/proxy.ts` has `repairProxyPrefs`, bypass parse and match (exact, suffix, IP, IPv4 CIDR), `parseSystemAnswer`, `routeFor`; `proxy-unreachable`, `proxy-auth`, `proxy-config` are error codes with messages in all 15 catalogs.
  - Verify: `npx vitest run src/shared/proxy.test.ts src/shared/i18n`; `npm run typecheck`.
  - Dependencies: none.
  - Files: `src/shared/proxy.ts(.test)`, `src/shared/errors.ts`, `src/shared/i18n/catalogs/*.json`.
- [x] **Task 2: Router and agents, spiked against local proxies** (M)
  - Acceptance: `chooseDispatcher` returns direct / HTTP / HTTPS / SOCKS5 agents; a local HTTP proxy and a tiny SOCKS5 server carry a request to a fake origin; 407 and refused map to `proxy-auth` / `proxy-unreachable`; the origin sees no request when the proxy is down; password sent as proxy credentials and absent from errors.
  - Verify: `npx vitest run src/main/proxy`.
  - Dependencies: 1.
  - Files: `src/main/proxy/{router,errors,prefs}.ts` and tests.

### Checkpoint: Foundation
- [x] Router works against real local proxies; the SOCKS5 warning is undici’s one-time process warning, acceptable (HTTPS-over-CONNECT is covered by the manual check).

## Phase 2: Every request follows the choice

- [x] **Task 3: `fetchText` through the router, with prefs on the bridge** (M)
  - Acceptance: per-hop choice; bypass/loopback/typed-local direct; proxied requests skip the DNS guard but keep the host-name check (pinned); proxy error codes returned; `RavenApi.proxy.setPrefs` validates and rebuilds its argument; main reads saved prefs at startup; real router installed in `index.ts`.
  - Verify: `npx vitest run src/main/fetch.test.ts src/main/proxy`.
  - Dependencies: 2.
  - Files: `src/main/fetch.ts`, `src/main/proxy/ipc.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts`, `src/renderer/src/lib/backend.ts`.
- [x] **Task 4: Renderer pushes prefs** (S)
  - Acceptance: `stores/proxy.ts` pushes on load and on change (plain data); password save/remove pushes too; no-op without a bridge.
  - Verify: store test.
  - Dependencies: 3.
  - Files: `stores/proxy.ts(.test)`, `ProxySettings.vue`, app bootstrap.
- [x] **Task 5: Sync transport** (S)
  - Acceptance: exchanges choose per request; proxy codes surface as sync errors; explicit `dispatcher` still wins.
  - Verify: `npx vitest run src/main/sync/transport.test.ts`.
  - Dependencies: 3.
  - Files: `src/main/sync/transport.ts`, error type if needed.
- [x] **Task 6: AI transport** (S)
  - Acceptance: requests choose per call; proxy codes surface as the job's code; host allowlist rules unchanged.
  - Verify: `npx vitest run src/main/ai`.
  - Dependencies: 3.
  - Files: `src/main/ai/transport.ts`, `src/shared/ai/types.ts`.

### Checkpoint: Main-process requests
- [x] `npm test`, `npm run test:db`, typecheck, lint pass; each transport reaches a fake origin via HTTP and SOCKS5.

## Phase 3: Renderer content, UI, docs

- [x] **Task 7: Chromium session** (M)
  - Acceptance: `applyProxyToSession` sets `direct` / `system` / `fixed_servers` / blocked per mode; `login` answered only for the configured proxy; applied on every prefs push and at startup.
  - Verify: `npx vitest run src/main/proxy/session.test.ts`.
  - Dependencies: 3.
  - Files: `src/main/proxy/session.ts(.test)`, `src/main/index.ts`.
- [x] **Task 8: Settings page and copy** (M)
  - Acceptance: dev:web notice; SOCKS5-password line; new description; the two "proxy isn't connected" notices removed or true; all 15 catalogs; arch tests pass.
  - Verify: `npx vitest run src/renderer src/shared/i18n`.
  - Dependencies: 4, 7.
  - Files: `ProxySettings.vue`, feeds & AI settings, catalogs.
- [x] **Task 9: Docs and final check** (S)
  - Acceptance: `PRODUCT.md` build status, `CLAUDE.md`, `README.md`, spec status; plan Results filled in; full suite and `npx electron-vite build` pass.
  - Dependencies: 8.

### Checkpoint: Complete
- [x] All spec success criteria met or the gap written down (gaps: real proxies, see Results in `tasks/plan-proxy.md`)
- [ ] Ready for review
