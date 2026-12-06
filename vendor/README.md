# vendor/

## node-gyp (12.4.0, patched)

`node-gyp` is a build-time tool that `better-sqlite3` and `electron-builder` use to compile native modules. It depends on `tar`, and every `tar` 7.x release has open security advisories, while upstream `node-gyp` still cannot run on `tar` 8 (tar 8 no longer extracts from a piped stream).

This copy differs from upstream in three ways:

- `lib/install.js`: the headers tarball is buffered and passed to `tar.extract({ input })`.
- `package.json`: `tar` is `^8.1.2`; `devDependencies` and `scripts` are removed so they are not installed.
- The root `package.json` lists it under `workspaces`, so npm uses it wherever something depends on `node-gyp`.

Remove this folder, and the `workspaces` entry, once upstream `node-gyp` supports `tar` 8.
