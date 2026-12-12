# Security policy

## Supported versions

Raven Reader is a desktop app with automatic updates, so only the latest stable release receives security fixes. Please update (Settings › About) and check that the problem still happens before you report it.

| Version        | Supported |
| -------------- | --------- |
| Latest `2.x`   | Yes       |
| Older releases | No        |
| Pre-releases   | No        |

## Reporting a vulnerability

Please **don't open a public issue** for a security problem.

Report it privately through GitHub: open the [Security tab](https://github.com/mrgodhani/raven-reader/security/advisories/new) and choose **Report a vulnerability**. Include:

- what you found and what an attacker could do with it,
- the Raven version, operating system and install type (macOS, AppImage, .deb or snap),
- steps to reproduce, or a proof of concept (a feed file or a local test server is ideal),
- anything you already know about a fix.

Don't test against other people's feeds, accounts or servers, and don't include real credentials or API keys in a report.

### What to expect

- An acknowledgement within 5 working days.
- An assessment and a plan, or a request for more detail, within 14 days.
- A fix in a new release, with a published advisory crediting you unless you'd rather stay anonymous. Please keep the details private until that release is out.

Raven is maintained by one person, so these are targets, not guarantees.

## Scope

In scope: the app and its build and release pipeline in this repository. Areas that matter most:

- **Feed and article content**: HTML sanitising, the reader, full-article fetching, code blocks, anything that could run script or load remote content in the renderer.
- **Process boundary**: the sandboxed renderer, the preload bridge and the main-process handlers (`src/main/ipc.ts`, `libraryIpc.ts`).
- **Network access**: the fetch layer and its private-address guard, redirect handling, proxy settings, sync and AI transports.
- **Secrets**: sync account passwords and tokens, AI provider keys and the proxy password, all kept in the OS keychain and never meant to reach the renderer, logs or errors.
- **Updates and releases**: update signature checks and the release workflow.

Out of scope:

- Problems that need an attacker who already controls the reader's machine or user account.
- Vulnerabilities in a sync service, an AI provider or a feed's own website. Report those to their owners.
- Findings that come only from a dependency's advisory with no reachable path in Raven. Dependabot already tracks these.
- Denial of service from a feed that is merely large or slow, which the size and time limits already bound.
- The `dev:web` browser mode, which is a development tool and not a shipped build.

## Safe harbour

Good-faith research that follows this policy, avoids harming other people's data and gives me reasonable time to fix the problem will not be met with legal action.
