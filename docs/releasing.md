# Releasing

Releases are cut by `.github/workflows/release.yml` on every push to `master`. It reads the version in `package.json`; if no `v<version>` tag exists yet, it publishes a GitHub Release, and otherwise it stops after that check.

**To ship a release, bump `version` in `package.json` in a pull request and merge it.** Commit the bump as `chore(release): <version>`. Never reuse a version: the tag decides, and an existing tag is never moved or overwritten. A version with a suffix, such as `2.1.0-beta.1`, is published as a pre-release.

What a release run does:

1. `version` reads `package.json` and the existing tags (`scripts/release-version.mjs`).
2. `verify` runs lint, typecheck, `npm test` and `npm run test:db` on the commit being released.
3. `build` runs four legs, each on a native runner so `better-sqlite3` matches its architecture: macOS arm64 and x64 (`.dmg`, `.zip`, signed and notarized) and Linux x64 and arm64 (`.AppImage`, `.deb`, and `.snap` on x64 only). Each leg builds only its own architecture. snapcraft is pinned to 8.x, because electron-builder's snap template uses `core20`, and the template exists only for x64, so an arm64 snap would need a build VM the runner lacks. A failed leg stops the release.
4. `release` merges the two macOS update files into one `latest-mac.yml` (`scripts/merge-mac-update-info.mjs`), checks that every installer and every update file is present and matches (version, file names and SHA-512, in `scripts/release-files.mjs`), then creates the tag on the commit that was built and publishes the Release with the files attached. This is the only job with write access.
5. `snap-store` uploads the x64 snap to the Snap Store once the Release exists: to `stable`, or to `beta` for a pre-release. It never runs on a dry run. If it fails, the GitHub Release stays as it is; re-run the failed job from the Actions page.

**Update metadata.** The app updates itself from these files (`spec/SPEC-auto-update.md`): `latest-mac.yml` lists both macOS zips (each mac leg names its own `latest-mac-<arch>.yml` and the release job merges them), and `latest-linux.yml` and `latest-linux-arm64.yml` cover the AppImages. A .deb or snap install only reads the version from `latest-linux.yml` and points the reader to the release page. Never delete or rename these files on a published release: installed copies read them to find the next version.

Release notes are generated from the pull requests merged since the previous `v2.*` release, grouped by label (`enhancement`, `bug`, `security`, `dependencies`; the rest under Other changes). Add the `skip-changelog` label to leave a pull request out. The first release, 2.0.0, uses the fixed text in `.github/first-release-notes.md`.

**Repository secrets** (Settings → Secrets and variables → Actions) for the macOS legs. A missing one fails the build with its name rather than producing an unsigned app:

| Secret                        | What                                                          |
| ----------------------------- | ------------------------------------------------------------- |
| `CSC_LINK`                    | Developer ID Application certificate (`.p12`), base64-encoded |
| `CSC_KEY_PASSWORD`            | the `.p12` password                                           |
| `APPLE_ID`                    | Apple ID used to notarize                                     |
| `APPLE_APP_SPECIFIC_PASSWORD` | app-specific password for that Apple ID                       |
| `APPLE_TEAM_ID`               | the developer team ID                                         |

**Snap Store.** The snap is published as `raven-reader` ([snapcraft.io/raven-reader](https://snapcraft.io/raven-reader)). One more repository secret, used only by the `snap-store` job:

| Secret                        | What                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------- |
| `SNAPCRAFT_STORE_CREDENTIALS` | the contents of the file written by `snapcraft export-login` (command below) |

Run this once as the snap's owner, paste the file's contents into the secret, then delete the file:

```bash
snapcraft export-login --snaps raven-reader \
  --acls package_access,package_push,package_release credentials.txt
```

Credentials expire (the command's `--expires` option sets how long), so renew the secret when an upload fails with an authorization error.

**Dry run.** Actions → Release → Run workflow with `dry_run` ticked builds, signs and notarizes every target and checks the installers, but publishes nothing. Use it after changing the build or the secrets.

**Windows (Microsoft Store).** `build-windows` runs in parallel with the macOS and Linux legs on native runners (`windows-latest`, `windows-11-arm`) and builds one Store package (`.appx`) per architecture, with the version as `x.y.z.0`. The packages are workflow artifacts (`store-win-x64`, `store-win-arm64`) of the Release run, never attached to the GitHub Release, because an unsigned Store package can't be installed from GitHub and the Store signs what it publishes. A failed Windows leg doesn't hold back the macOS and Linux Release, and pre-releases skip it. `bundle-windows` then joins the two packages into one `.msixbundle` (artifact `store-bundle`) and checks its version and architectures (`scripts/store-bundle.mjs`); a dry run stops there. No secret is needed to build: the package identity in `electron-builder.yml` is public.

`microsoft-store` submits that bundle to the Store once the GitHub Release exists, with a pinned Microsoft Store CLI (`msstore`, its telemetry turned off). The submission goes into certification; whether a certified build goes live on its own is set in Partner Center. A submission still pending from an earlier release is replaced. It never runs on a dry run, and if it fails the GitHub Release and the snap stay as they are; re-run the failed job. The Store requires the **first submission to be made by hand** in Partner Center (listing, screenshots, age rating, privacy policy, pricing): upload the `store-bundle` artifact from a Release run, so every later submission is a bundle too. Until then the job fails, naming what is missing. It needs four repository secrets from an Entra app with the Manager role in Partner Center (Account settings › User management › Microsoft Entra applications), plus one repository variable:

| Name                    | Kind     | What                                                                      |
| ----------------------- | -------- | ------------------------------------------------------------------------- |
| `MSSTORE_TENANT_ID`     | secret   | the Entra tenant ID                                                       |
| `MSSTORE_CLIENT_ID`     | secret   | the Entra app's client ID                                                 |
| `MSSTORE_CLIENT_SECRET` | secret   | a client secret of that app; renew it before it expires                   |
| `MSSTORE_SELLER_ID`     | secret   | Partner Center › Account settings › Legal info › Developer, the Seller ID |
| `MSSTORE_PRODUCT_ID`    | variable | the Store ID (Product management › Product identity); public              |

Not yet in place: an arm64 snap.
