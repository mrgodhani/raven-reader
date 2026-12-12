<!-- The PR title becomes the squash commit on master: `type(scope): subject` (Conventional Commits). -->

## What and why

<!-- What changes, and the reason. Link the spec, plan or issue: Closes #123 -->

## How it was tested

<!-- Tests added or changed (work is test-first), and anything checked by hand. -->

## Checklist

- [ ] Tests written first; `npm test` and `npm run test:db` pass
- [ ] `npm run typecheck` and `npm run lint` pass
- [ ] New or changed UI strings are in all 15 catalogs (`src/shared/i18n/catalogs/`)
- [ ] UI follows the design system (`DESIGN.md`); logical utilities only (`ps-`, `start-`, …)
- [ ] `PRODUCT.md` updated if a product decision or the build status changed
- [ ] Nothing user-visible claims something that isn't wired

## Screenshots

<!-- For UI changes: light and dark, and a right-to-left language if layout is touched (`?lang=ar`). Delete if not needed. -->
