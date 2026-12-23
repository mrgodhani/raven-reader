# Contributing to Raven Reader

Thanks for helping. Raven is a local-first desktop feed reader for macOS and Linux, built with Electron, Vue 3 and TypeScript. This page is the short version of how to get a change merged. [docs/development.md](docs/development.md) has the commands and CI detail, and [docs/releasing.md](docs/releasing.md) how releases work; [CLAUDE.md](CLAUDE.md) has the architecture.

## Before you start

- **Bugs and small fixes:** open a pull request, or an [issue](https://github.com/mrgodhani/raven-reader/issues) first if you aren't sure what the right behaviour is.
- **New features or behaviour changes:** open an issue first so we can agree on the shape before you build it. [PRODUCT.md](PRODUCT.md) records what Raven does and the decisions already made, with dates. Read it first, because a change that goes against a recorded decision will be sent back.
- Raven supports macOS and Linux only.

## Set up

Use the Node version in `.nvmrc`.

```bash
npm ci               # install exactly what package-lock.json says
npm run dev          # desktop app with hot reload
npm run dev:sample   # desktop app on a sample library (a separate database)
npm run dev:web      # interface only, in a browser at http://localhost:5174
```

Use `npm ci` rather than `npm install` unless you are changing a dependency (see [Dependencies and the lockfile](#dependencies-and-the-lockfile)). Either one sets up the Husky commit hook.

## Make the change

1. Branch off `master`. Keep the branch short-lived and the change small and focused; unrelated cleanups belong in their own pull request.
2. **Write the test first.** Add a failing Vitest or Vue Test Utils test, then the code that makes it pass. A bug fix includes a regression test for that bug. Test conventions (portals, jsdom stubs, main-process tests) are in CLAUDE.md under Conventions.
3. Follow the code you are in. Prettier and ESLint decide formatting; `npm run format` rewrites files.
4. Run every check before you push:

   ```bash
   npm run lint
   npm run typecheck
   npm test
   npm run test:db      # database and sync tests, under Electron's Node
   ```

   CI runs the same checks, plus a production build, on every pull request. Don't lower a threshold, skip a test or loosen a check to get green.

## Things that are easy to miss

- **Strings are translated.** Raven ships 15 languages. A new or changed string goes in `src/shared/i18n/catalogs/en.json` and in all 14 other catalogs in the same change (a draft translation is fine; English left in place is not). No user-visible English in templates or code. Use logical CSS utilities (`ps-`, `me-`, `text-start`), never `pl-`, `left-` or `text-left`, so right-to-left languages work. See [`src/shared/i18n/TRANSLATING.md`](src/shared/i18n/TRANSLATING.md).
- **UI follows the design system.** Read [DESIGN.md](DESIGN.md) before changing the interface. If your change alters the system, update `.impeccable/design-full.md` and `DESIGN.md` in the same pull request.
- **Process boundary.** Network, file and keychain access happens in the main process. The renderer reaches it only through the typed `RavenApi` bridge. Validate everything that crosses it.
- **Secrets.** Never commit a key, token or password, and never log one. Keys the reader enters are stored with `safeStorage` and never sent back to the renderer.
- **Errors are codes**, not sentences, and are translated where they are shown. Don't fail silently at a network, database or file boundary.
- **Product copy** is plain and specific, and never claims something works that isn't wired up. PRODUCT.md's build status says what is real.
- **Database changes** go through `npx drizzle-kit generate`. Never edit a migration that has been released.

## Dependencies and the lockfile

`package-lock.json` is committed, and CI and releases install with `npm ci`, so the lockfile is what actually ships.

- Commit lockfile changes together with the `package.json` change that caused them.
- Never edit `package-lock.json` by hand. Change `package.json` or run `npm install <package>`, and commit the result.
- Review the lockfile diff in your own pull request. A single direct bump can pull in many indirect changes.
- One dependency (or one small related group) per pull request, so a failure points at its cause and a revert stays clean. Read the changelog, not just the version number, and run the full suite before and after.
- Prefer what the stack already provides to a new dependency. A new one needs a reason in the pull request: what it replaces, its size, whether it is maintained, and its licence.
- If `npm ci` complains that `package.json` and the lockfile are out of step, regenerate the lockfile with `npm install` and commit it; don't work around the error.

## Commits and pull requests

Commits and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/): `type(scope): subject`, for example `fix(db): keep etag on 304`.

- Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `build`, `ci`, `chore`, `revert`, `style`.
- Scope is optional and lowercase (`sync`, `ai`, `proxy`, `refresh`, `db`, `i18n`, `ui`, `reader`, `settings`, `release`, `deps`).
- The subject is imperative and lowercase, with no full stop. The header is at most 100 characters.
- Mark a breaking change with `!` after the type or scope, or a `BREAKING CHANGE:` footer.
- A Husky hook checks each commit message. Don't bypass it with `--no-verify`.

Pull requests are **squash-merged**, so the PR title becomes the commit on `master`; CI checks the title. In the description, say what changed and why, how you verified it, and attach a screenshot for any interface change. A `?theme=dark&select=<articleId>`-style [dev preview URL](docs/development.md#run-it-from-source) is a good way to show a state. Add the `skip-changelog` label only if the change shouldn't appear in release notes.

Don't bump the version or create tags. Releases are cut by maintainers; see [Releasing](docs/releasing.md).

## Security

Report vulnerabilities privately, following [SECURITY.md](SECURITY.md), not in a public issue or pull request.

## Conduct

Be kind and assume good faith. Critique the code, not the person.

## Licence

By contributing you agree that your work is released under the project's [MIT License](LICENSE).
