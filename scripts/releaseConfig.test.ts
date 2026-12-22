// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { LOCALES } from '../src/shared/i18n/locales'

const read = (file: string): string => readFileSync(resolve(__dirname, '..', file), 'utf8')
const builder = parse(read('electron-builder.yml'))
const pkg = JSON.parse(read('package.json'))

type Target = string | { target: string; arch?: string[] }
const archesOf = (targets: Target[], name: string): string[] => {
  const t = targets.find((x) => (typeof x === 'string' ? x : x.target) === name)
  return !t || typeof t === 'string' ? [] : (t.arch ?? [])
}
const targetNames = (targets: Target[]): string[] =>
  targets.map((x) => (typeof x === 'string' ? x : x.target))

describe('electron-builder.yml', () => {
  it('publishes to this repository on GitHub, not a placeholder host', () => {
    expect(builder.publish).toMatchObject({
      provider: 'github',
      owner: 'mrgodhani',
      repo: 'raven-reader'
    })
    expect(read('electron-builder.yml')).not.toMatch(/example\.com|electronjs\.org/)
  })

  it('builds dmg and zip on macOS, and AppImage, deb and snap on Linux', () => {
    expect(targetNames(builder.mac.target).sort()).toEqual(['dmg', 'zip'])
    expect(targetNames(builder.linux.target).sort()).toEqual(['AppImage', 'deb', 'snap'])
  })

  // An arch list on a target overrides the release leg's --x64 / --arm64 flag, so every leg
  // would build both architectures with its own better-sqlite3 binary (npmRebuild is off).
  it('leaves the architecture to the build leg’s flag', () => {
    for (const name of targetNames(builder.mac.target)) {
      expect(archesOf(builder.mac.target, name)).toEqual([])
    }
    for (const name of targetNames(builder.linux.target)) {
      expect(archesOf(builder.linux.target, name)).toEqual([])
    }
  })

  it('notarizes the macOS build', () => {
    expect(builder.mac.notarize).toBe(true)
  })

  // Electron security checklist, item 19. The packaged binary can't be turned into a plain Node
  // runtime or a debugger target, runs only the validated app.asar, and gives file:// pages no
  // more than a browser would (the app's pages are served from app://).
  it('flips the Electron fuses that harden the packaged binary', () => {
    expect(builder.electronFuses).toEqual({
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false
    })
  })

  // DYLD_* variables would let anyone who can start the app inject a library into it.
  it('doesn’t let DYLD_ environment variables into the hardened runtime', () => {
    const entitlements = read('build/entitlements.mac.plist')
    expect(entitlements).toContain('com.apple.security.cs.allow-jit')
    expect(entitlements).not.toContain('allow-dyld-environment-variables')
  })

  it('puts the architecture in every artifact name that would otherwise collide', () => {
    const names = [builder.mac.artifactName, builder.appImage.artifactName]
    for (const name of names) expect(name).toContain('${arch}')
    // A dmg-specific name would override the mac-wide one and drop the architecture.
    expect(builder.dmg?.artifactName ?? builder.mac.artifactName).toContain('${arch}')
  })

  // Windows ships only through the Microsoft Store (spec/SPEC-windows-store.md): one appx per
  // architecture, built on a native runner, so no arch list and no installer.
  it('builds only the Store package on Windows, leaving the architecture to the leg', () => {
    expect(targetNames(builder.win.target)).toEqual(['appx'])
    expect(archesOf(builder.win.target, 'appx')).toEqual([])
    expect(builder.nsis).toBeUndefined()
    expect(pkg.scripts['build:win']).toBe('npm run build && electron-builder --win appx')
  })

  describe('the Store package', () => {
    const appx = builder.appx ?? {}

    it('carries the reserved name and Raven’s own application id', () => {
      expect(appx.displayName).toBe('Raven Reader')
      expect(appx.applicationId).toBe('RavenReader')
    })

    // From Partner Center › Product identity. The Store refuses a package whose identity
    // differs from these by a single character.
    it('has the Partner Center identity', () => {
      expect(appx.identityName).toBe('MeetGodhani.RavenReader')
      expect(appx.publisher).toBe('CN=0E038B47-E663-4CC4-960B-80BE83CAE659')
      expect(appx.publisherDisplayName).toBe('Meet Godhani')
    })

    it('lists the 15 interface languages, US English first as the default', () => {
      const expected = LOCALES.map((l) => (l.code === 'en' ? 'en-US' : l.code))
      expect(appx.languages[0]).toBe('en-US')
      expect([...appx.languages].sort()).toEqual([...expected].sort())
    })

    it('starts at Windows 10 1809, declares network use and never registers a login item', () => {
      expect(appx.minVersion).toBe('10.0.17763.0')
      expect(appx.capabilities).toEqual(['internetClient'])
      expect(appx.addAutoLaunchExtension).toBe(false)
    })

    it('names each package by version and architecture, so the two legs never collide', () => {
      expect(appx.artifactName).toBe('${name}-${version}-${arch}.${ext}')
    })

    it('has transparent tiles with the name shown', () => {
      expect(appx.backgroundColor).toBe('transparent')
      expect(appx.showNameOnTiles).toBe(true)
    })
  })
})

describe('package.json metadata', () => {
  it('names a real author and the repository', () => {
    expect(pkg.author).toBe('Meet Godhani')
    expect(pkg.homepage).toBe('https://github.com/mrgodhani/raven-reader')
    expect(pkg.repository).toMatchObject({ url: expect.stringContaining('mrgodhani/raven-reader') })
  })

  it('has a Linux maintainer for the deb', () => {
    expect(builder.linux.maintainer).toContain('Meet Godhani')
  })
})

describe('dev-app-update.yml', () => {
  it('points development update checks at this repository’s releases', () => {
    expect(parse(read('dev-app-update.yml'))).toMatchObject({
      provider: 'github',
      owner: 'mrgodhani',
      repo: 'raven-reader'
    })
    expect(read('dev-app-update.yml')).not.toContain('example.com')
  })
})

describe('ci.yml', () => {
  const ci = parse(read('.github/workflows/ci.yml'))

  it('runs on pull requests into and pushes to master, the default branch', () => {
    expect(ci.on.pull_request.branches).toEqual(['master'])
    expect(ci.on.push.branches).toEqual(['master'])
  })

  it('lints the workflow files themselves', () => {
    const steps = JSON.stringify(ci.jobs.actionlint?.steps ?? [])
    expect(steps).toContain('actionlint')
  })
})

describe('release.yml', () => {
  const text = read('.github/workflows/release.yml')
  const wf = parse(text)
  const stepsOf = (job: string): Array<Record<string, string>> => wf.jobs[job].steps
  const uses = (): string[] =>
    Object.values<{ steps?: Array<{ uses?: string }> }>(wf.jobs).flatMap((j) =>
      (j.steps ?? []).map((s) => s.uses ?? '').filter(Boolean)
    )

  it('runs on pushes to master and on manual dispatch with a dry-run switch', () => {
    expect(wf.on.push.branches).toEqual(['master'])
    expect(wf.on.workflow_dispatch.inputs.dry_run.type).toBe('boolean')
  })

  it('queues releases instead of cancelling or racing them', () => {
    expect(wf.concurrency['cancel-in-progress']).toBe(false)
  })

  it('reads by default and writes only in the release job', () => {
    expect(wf.permissions).toEqual({ contents: 'read' })
    const writers = Object.entries<{ permissions?: Record<string, string> }>(wf.jobs)
      .filter(([, job]) => job.permissions?.contents === 'write')
      .map(([name]) => name)
    expect(writers).toEqual(['release'])
  })

  it('orders the jobs version, verify, build, release', () => {
    expect(wf.jobs.verify.needs).toContain('version')
    expect(wf.jobs.build.needs).toEqual(expect.arrayContaining(['version', 'verify']))
    expect(wf.jobs.release.needs).toContain('build')
  })

  it('builds each architecture on a native runner and finishes every leg', () => {
    expect(wf.jobs.build.strategy['fail-fast']).toBe(false)
    const legs = wf.jobs.build.strategy.matrix.include as Array<{ runner: string; args: string }>
    expect(legs.map((l) => `${l.runner} ${l.args}`).sort()).toEqual([
      'macos-15-intel --mac --x64',
      'macos-latest --mac --arm64',
      'ubuntu-24.04-arm --linux AppImage deb --arm64',
      'ubuntu-latest --linux --x64'
    ])
  })

  // electron-builder's prebuilt snap template is x64 only; an arm64 snap needs a build VM the
  // runner lacks. Until that is solved, the arm64 leg leaves snap out and the check expects it.
  it('leaves the arm64 snap out of both the build and the installer check', () => {
    const legs = wf.jobs.build.strategy.matrix.include as Array<{ name: string; args: string }>
    expect(legs.find((l) => l.name === 'linux-arm64')?.args).not.toContain('snap')
    const check = stepsOf('release').find((s) => s.run?.includes('release-files.mjs'))
    expect(check?.run).toContain(
      'node scripts/release-files.mjs "$VERSION" release-files "linux arm64 snap"'
    )
  })

  it('names exactly the leg’s own architecture in its builder flags', () => {
    const legs = wf.jobs.build.strategy.matrix.include as Array<{ arch: string; args: string }>
    for (const leg of legs) {
      const archFlags = leg.args.split(/\s+/).filter((a) => /^--(x64|arm64|ia32|armv7l)$/.test(a))
      expect(archFlags).toEqual([`--${leg.arch}`])
    }
  })

  // snapcraft 9 dropped core20, the base electron-builder's snap template uses.
  it('installs a snapcraft that still builds core20 snaps', () => {
    const install = stepsOf('build').find((s) => s.run?.includes('snap install snapcraft'))
    expect(install?.run).toContain('--channel=8.x/stable')
  })

  it('never publishes from a build leg and never gives it a GitHub token', () => {
    const build = JSON.stringify(wf.jobs.build)
    expect(build).toContain('--publish never')
    expect(build).not.toMatch(/GH_TOKEN|GITHUB_TOKEN/)
  })

  it('hands the Apple secrets only to the macOS build step', () => {
    const withSecrets = stepsOf('build').filter((s) => JSON.stringify(s).includes('secrets.'))
    expect(withSecrets.length).toBeGreaterThan(0)
    for (const step of withSecrets) expect(step.if).toContain('mac')
    expect(JSON.stringify(wf.jobs.verify)).not.toContain('secrets.')
    expect(JSON.stringify(wf.jobs.release)).not.toMatch(/secrets\.(CSC|APPLE)/)
  })

  it('names a missing signing secret instead of building unsigned', () => {
    for (const name of [
      'CSC_LINK',
      'CSC_KEY_PASSWORD',
      'APPLE_ID',
      'APPLE_APP_SPECIFIC_PASSWORD',
      'APPLE_TEAM_ID'
    ]) {
      expect(text).toContain(name)
    }
  })

  // A macOS app without app-update.yml never checks for updates (installKind.ts), so a release that
  // lost the file would leave its readers on that version for good.
  it('refuses to upload a macOS app that has no app-update.yml', () => {
    const steps = stepsOf('build')
    const at = (name: string): number => steps.findIndex((step) => step.name === name)
    const check = at('Check the macOS app can update itself')
    expect(check).toBeGreaterThan(at('Build, sign and notarize (macOS)'))
    expect(check).toBeLessThan(
      steps.findIndex((step) => /dist\/\*\.dmg/.test(JSON.stringify(step)))
    )
    expect(steps[check].if).toBe("matrix.platform == 'mac'")
    expect(steps[check].run).toContain('Contents/Resources/app-update.yml')
    expect(steps[check].run).toContain('exit 1')
  })

  it('pins every action to a full commit SHA', () => {
    expect(uses().length).toBeGreaterThan(0)
    for (const u of uses()) expect(u).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
  })

  it('skips building when the version is already released, unless it is a dry run', () => {
    expect(wf.jobs.verify.if).toContain('should_release')
    expect(wf.jobs.verify.if).toContain('dry_run')
  })

  describe('build-windows', () => {
    const job = () => wf.jobs['build-windows']
    const legs = (): Array<{ name: string; runner: string; arch: string }> =>
      job().strategy.matrix.include

    it('builds after verify, on a native runner per architecture, finishing every leg', () => {
      expect(job().needs).toEqual(expect.arrayContaining(['version', 'verify']))
      expect(job()['runs-on']).toBe('${{ matrix.runner }}')
      expect(job().strategy['fail-fast']).toBe(false)
      expect(
        legs()
          .map((l) => `${l.name} ${l.runner} ${l.arch}`)
          .sort()
      ).toEqual(['win-arm64 windows-11-arm arm64', 'win-x64 windows-latest x64'])
    })

    // An appx version has no pre-release part: a beta would become the stable version's number.
    it('skips pre-releases, even on a dry run', () => {
      expect(job().if).toContain("needs.version.outputs.prerelease != 'true'")
      expect(job().if).toContain('should_release')
      expect(job().if).toContain('dry_run')
    })

    // W1: npm's node-gyp can't find the runners' Visual Studio 2026, so nothing is compiled and
    // better-sqlite3 loads the Node-API binary it ships.
    it('installs without scripts, then fetches Electron', () => {
      const runs = (job().steps as Array<{ run?: string }>).map((s) => s.run ?? '')
      const ci = runs.findIndex((r) => r.includes('npm ci --ignore-scripts'))
      const electron = runs.findIndex((r) => r.includes('npx install-electron'))
      const build = runs.findIndex((r) => r.includes('npm run build'))
      expect(ci).toBeGreaterThanOrEqual(0)
      expect(electron).toBeGreaterThan(ci)
      expect(build).toBeGreaterThan(electron)
    })

    it('builds only the appx for the leg’s own architecture and never publishes', () => {
      const text = JSON.stringify(job())
      expect(text).toContain('--win appx --${{ matrix.arch }}')
      expect(text).toContain('--publish never')
      expect(text).not.toMatch(/GH_TOKEN|GITHUB_TOKEN|secrets\./)
    })

    it('checks the package’s version against appx-version.mjs', () => {
      const steps = job().steps as Array<{ run?: string }>
      expect(steps.some((s) => s.run?.includes('appx-version.mjs'))).toBe(true)
    })

    // The release job attaches every artifact matching its download pattern to the GitHub
    // Release, so the Windows packages must never match it.
    it('uploads the package under a name the GitHub Release never downloads', () => {
      const upload = (job().steps as Array<{ uses?: string; with?: Record<string, string> }>).find(
        (s) => s.uses?.startsWith('actions/upload-artifact@')
      )
      expect(upload?.with?.name).toBe('store-${{ matrix.name }}')
      expect(upload?.with?.path).toBe('dist/*.appx')
      expect(upload?.with?.['if-no-files-found']).toBe('error')
      const download = stepsOf('release').find((s) =>
        s.uses?.startsWith('actions/download-artifact@')
      )
      const pattern = (download as { with?: { pattern?: string } }).with?.pattern ?? ''
      const glob = new RegExp(`^${pattern.replace(/\*/g, '.*')}$`)
      for (const leg of legs()) expect(glob.test(`store-${leg.name}`)).toBe(false)
    })

    it('never holds up the macOS and Linux release', () => {
      expect(wf.jobs.release.needs).not.toContain('build-windows')
    })
  })

  // The Store CLI submits one file per call, and a second call would drop the first package
  // from the draft, so both architectures go to the Store as one bundle.
  describe('bundle-windows', () => {
    const job = () => wf.jobs['bundle-windows']
    const steps = (): Array<{
      uses?: string
      run?: string
      env?: Record<string, string>
      with?: Record<string, string | boolean>
    }> => job().steps

    // It needs no condition of its own: it is skipped whenever build-windows is, and so runs on
    // a dry run, which checks the bundle before any submission depends on it.
    it('runs after both Windows legs, on dry runs too', () => {
      expect(job().needs).toEqual(expect.arrayContaining(['version', 'build-windows']))
      expect(job().if).toBeUndefined()
      expect(job()['runs-on']).toBe('windows-latest')
    })

    it('takes both packages the Windows legs uploaded', () => {
      const download = steps().find((s) => s.uses?.startsWith('actions/download-artifact@'))
      expect(download?.with?.pattern).toBe('store-win-*')
      expect(download?.with?.['merge-multiple']).toBe(true)
    })

    it('bundles exactly two packages with makeappx, at the release’s version', () => {
      const bundle = steps().find((s) => s.run?.includes('makeappx'))
      expect(bundle?.run).toMatch(/Count -ne 2/)
      expect(bundle?.run).toContain('bundle')
      expect(bundle?.run).toContain('/bv')
      expect(bundle?.run).toContain('appx-version.mjs')
      expect(bundle?.run).toContain('.msixbundle')
      expect(JSON.stringify(bundle?.env)).toContain('needs.version.outputs.version')
    })

    it('checks the bundle’s manifest with store-bundle.mjs before uploading it', () => {
      const runs = steps().map((s) => s.run ?? '')
      const bundle = runs.findIndex((r) => r.includes('makeappx'))
      const check = runs.findIndex((r) => r.includes('store-bundle.mjs'))
      const upload = steps().findIndex((s) => s.uses?.startsWith('actions/upload-artifact@'))
      expect(runs[check]).toContain('AppxBundleManifest.xml')
      expect(check).toBeGreaterThan(bundle)
      expect(upload).toBeGreaterThan(check)
    })

    it('uploads the bundle under a name the GitHub Release never downloads', () => {
      const upload = steps().find((s) => s.uses?.startsWith('actions/upload-artifact@'))
      expect(upload?.with?.name).toBe('store-bundle')
      expect(upload?.with?.path).toBe('dist/*.msixbundle')
      expect(upload?.with?.['if-no-files-found']).toBe('error')
      const download = stepsOf('release').find((s) =>
        s.uses?.startsWith('actions/download-artifact@')
      )
      const pattern = (download as { with?: { pattern?: string } }).with?.pattern ?? ''
      expect(new RegExp(`^${pattern.replace(/\*/g, '.*')}$`).test('store-bundle')).toBe(false)
    })

    it('has no secrets and no token', () => {
      expect(JSON.stringify(job())).not.toMatch(/GH_TOKEN|GITHUB_TOKEN|secrets\./)
    })
  })

  describe('Microsoft Store', () => {
    const job = () => wf.jobs['microsoft-store']
    const steps = (): Array<{
      name?: string
      uses?: string
      run?: string
      env?: Record<string, string>
      with?: Record<string, string>
    }> => job().steps
    const SECRETS = [
      'MSSTORE_TENANT_ID',
      'MSSTORE_SELLER_ID',
      'MSSTORE_CLIENT_ID',
      'MSSTORE_CLIENT_SECRET'
    ]

    // Like the Snap Store: only a version that has a GitHub Release goes to the Store, and a
    // re-run of the failed jobs submits it once the Release exists.
    it('runs after the GitHub Release and the bundle, never on a dry run', () => {
      expect(job().needs).toEqual(expect.arrayContaining(['version', 'release', 'bundle-windows']))
      expect(job().if).toContain('dry_run')
      expect(job()['runs-on']).toBe('windows-latest')
    })

    it('never holds up the GitHub Release or the Snap Store', () => {
      for (const other of ['release', 'snap-store']) {
        expect(wf.jobs[other].needs).not.toContain('microsoft-store')
      }
    })

    it('has read-only repository access and takes no GitHub token', () => {
      expect(job().permissions ?? wf.permissions).toEqual({ contents: 'read' })
      expect(JSON.stringify(job())).not.toMatch(/GH_TOKEN|GITHUB_TOKEN/)
    })

    it('submits the bundle bundle-windows uploaded', () => {
      const download = steps().find((s) => s.uses?.startsWith('actions/download-artifact@'))
      expect(download?.with?.name).toBe('store-bundle')
    })

    it('installs a pinned msstore release and checks its SHA-256 before running it', () => {
      const install = steps().find((s) => s.run?.includes('msstore-cli/releases/download'))
      expect(install?.env?.MSSTORE_CLI_VERSION).toMatch(/^v\d+\.\d+\.\d+$/)
      expect(install?.env?.MSSTORE_CLI_SHA256).toMatch(/^[0-9a-f]{64}$/)
      expect(install?.run).toContain('Get-FileHash')
      expect(install?.run).not.toContain('releases/latest')
      const runs = steps().map((s) => s.run ?? '')
      const installAt = runs.findIndex((r) => r.includes('msstore-cli/releases/download'))
      const firstUse = runs.findIndex((r) => /^\s*msstore /m.test(r))
      expect(firstUse).toBeGreaterThan(installAt)
    })

    // The CLI sends telemetry unless told not to, and `msstore settings` only works once it is
    // configured, so the setting is written before its first command.
    it('turns the CLI’s telemetry off before its first command', () => {
      const runs = steps().map((s) => s.run ?? '')
      const off = runs.findIndex((r) => /telemetrySettings\.json/.test(r))
      const firstUse = runs.findIndex((r) => /^\s*msstore /m.test(r))
      expect(runs[off]).toMatch(/"TelemetryEnabled"\s*:\s*false/)
      expect(off).toBeGreaterThanOrEqual(0)
      expect(firstUse).toBeGreaterThan(off)
    })

    it('hands the Partner Center credentials to the submit step alone', () => {
      const withSecrets = steps().filter((s) => JSON.stringify(s).includes('secrets.'))
      expect(withSecrets).toHaveLength(1)
      for (const name of SECRETS) {
        expect(withSecrets[0].env?.[name]).toBe(`\${{ secrets.${name} }}`)
      }
      // Only this job may see them.
      for (const other of ['verify', 'build', 'build-windows', 'bundle-windows', 'release']) {
        expect(JSON.stringify(wf.jobs[other])).not.toContain('MSSTORE_')
      }
    })

    it('names a missing secret or product ID before submitting anything', () => {
      const submit = steps().find((s) => s.run?.includes('msstore publish'))
      const run = submit?.run ?? ''
      for (const name of SECRETS) expect(run).toContain(`'${name}'`)
      expect(submit?.env?.MSSTORE_PRODUCT_ID).toBe('${{ vars.MSSTORE_PRODUCT_ID }}')
      expect(run).toContain('MSSTORE_PRODUCT_ID')
      expect(run.indexOf('::error::')).toBeLessThan(run.indexOf('msstore reconfigure'))
    })

    it('signs in without a prompt and replaces the submission’s packages with the bundle', () => {
      const run = steps().find((s) => s.run?.includes('msstore publish'))?.run ?? ''
      for (const flag of ['--tenantId', '--sellerId', '--clientId', '--clientSecret']) {
        expect(run).toContain(flag)
      }
      expect(run).toMatch(/msstore publish .*\.msixbundle|msstore publish \$bundle/)
      expect(run).toContain('--appId $env:MSSTORE_PRODUCT_ID')
      expect(run).toContain('--replacePackages')
      expect(run).not.toContain('--noCommit')
    })

    it('fails the job when either CLI command fails', () => {
      const run = steps().find((s) => s.run?.includes('msstore publish'))?.run ?? ''
      expect(run.match(/\$LASTEXITCODE -ne 0/g)?.length).toBeGreaterThanOrEqual(2)
    })
  })

  it('stops before tagging on a dry run and checks the file set first', () => {
    const steps = stepsOf('release')
    const names = steps.map((s) => s.name)
    const check = names.findIndex((n) => /installers/i.test(n))
    const publish = steps.findIndex((s) => s.run?.includes('gh release create'))
    expect(check).toBeGreaterThanOrEqual(0)
    expect(publish).toBeGreaterThan(check)
    expect(steps[publish].if).toContain('dry_run')
  })

  describe('update metadata', () => {
    const legs = (): Array<{ name: string; platform: string; arch?: string }> =>
      wf.jobs.build.strategy.matrix.include

    it('gives each macOS leg its own latest-mac file so the two never collide', () => {
      for (const leg of legs().filter((l) => l.platform === 'mac')) {
        expect(leg.name).toBe(`mac-${leg.arch}`)
      }
      const rename = stepsOf('build').find((s) => s.run?.includes('latest-mac-'))
      expect(rename?.if).toBe("matrix.platform == 'mac'")
      expect(rename?.run).toContain('mv dist/latest-mac.yml "dist/latest-mac-${ARCH}.yml"')
      expect(JSON.stringify(rename?.env)).toContain('matrix.arch')
    })

    it('uploads the update metadata from every leg', () => {
      const upload = stepsOf('build').find((s) => s.uses?.startsWith('actions/upload-artifact'))
      expect(String((upload as unknown as { with: { path: string } }).with.path)).toContain(
        'dist/latest*.yml'
      )
      const rename = stepsOf('build').findIndex((s) => s.run?.includes('latest-mac-'))
      const uploadAt = stepsOf('build').findIndex((s) =>
        s.uses?.startsWith('actions/upload-artifact')
      )
      expect(rename).toBeGreaterThanOrEqual(0)
      expect(uploadAt).toBeGreaterThan(rename)
    })

    it('merges latest-mac.yml, then checks everything, then publishes', () => {
      const steps = stepsOf('release')
      const merge = steps.findIndex((s) => s.run?.includes('merge-mac-update-info.mjs'))
      const check = steps.findIndex((s) => s.run?.includes('release-files.mjs'))
      const publish = steps.findIndex((s) => s.run?.includes('gh release create'))
      expect(merge).toBeGreaterThanOrEqual(0)
      expect(check).toBeGreaterThan(merge)
      expect(publish).toBeGreaterThan(check)
    })
  })

  describe('Snap Store', () => {
    const job = wf.jobs['snap-store']
    const steps = (): Array<Record<string, string>> => job.steps

    it('runs only after the GitHub Release exists, and never on a dry run', () => {
      expect(job.needs).toEqual(expect.arrayContaining(['version', 'release']))
      expect(job.if).toContain('dry_run')
    })

    it('has read-only repository access and takes no GitHub token', () => {
      expect(job.permissions ?? wf.permissions).toEqual({ contents: 'read' })
      expect(JSON.stringify(job)).not.toMatch(/GH_TOKEN|GITHUB_TOKEN/)
    })

    it('hands the store credentials to the upload step alone', () => {
      const withSecrets = steps().filter((s) => JSON.stringify(s).includes('secrets.'))
      expect(withSecrets).toHaveLength(1)
      expect(withSecrets[0].run).toContain('snapcraft upload')
      expect(JSON.stringify(withSecrets[0].env)).toContain('secrets.SNAPCRAFT_STORE_CREDENTIALS')
      // Only the Snap Store job may see them: the build and release jobs build and publish files.
      for (const other of ['verify', 'build', 'release']) {
        expect(JSON.stringify(wf.jobs[other])).not.toContain('SNAPCRAFT')
      }
    })

    it('uploads the x64 snap, to stable for a release and to beta for a pre-release', () => {
      const upload = steps().find((s) => s.run?.includes('snapcraft upload'))
      expect(upload?.run).toContain('--release=stable')
      expect(upload?.run).toContain('--release=beta')
      expect(upload?.run).toMatch(/\.snap/)
      const download = steps().find((s) => s.uses?.startsWith('actions/download-artifact'))
      expect(JSON.stringify(download)).toContain('dist-linux-x64')
    })

    it('uses the same pinned snapcraft the build does', () => {
      const install = steps().find((s) => s.run?.includes('snap install snapcraft'))
      expect(install?.run).toContain('--channel=8.x/stable')
    })
  })

  it('writes release notes from merged PRs, from the previous v2 tag', () => {
    expect(text).toContain('--generate-notes')
    expect(text).toContain('--notes-start-tag')
    expect(text).toContain('--notes-file')
  })

  it('tags the commit that was built', () => {
    expect(text).toContain('--target "$GITHUB_SHA"')
  })

  it('passes workflow data to scripts through env, not string interpolation', () => {
    for (const job of Object.values<{ steps?: Array<{ run?: string }> }>(wf.jobs)) {
      for (const step of job.steps ?? []) {
        expect(step.run ?? '').not.toMatch(/\$\{\{\s*(needs|inputs|github\.event)/)
      }
    }
  })
})

describe('release notes', () => {
  it('groups PRs by label', () => {
    const notes = parse(read('.github/release.yml'))
    expect(notes.changelog.exclude.labels).toContain('skip-changelog')
    const byTitle = Object.fromEntries(
      notes.changelog.categories.map((c: { title: string; labels: string[] }) => [
        c.title,
        c.labels
      ])
    )
    expect(byTitle['Features']).toContain('enhancement')
    expect(byTitle['Fixes']).toContain('bug')
    expect(byTitle['Security']).toContain('security')
    expect(byTitle['Dependencies']).toContain('dependencies')
    expect(Object.values(byTitle).flat()).toContain('*')
  })

  it('has fixed text for the first v2 release', () => {
    expect(read('.github/first-release-notes.md')).toMatch(/Raven Reader 2/)
  })
})

describe('release bump scripts', () => {
  const bumps = Object.entries(pkg.scripts as Record<string, string>).filter(([k]) =>
    k.startsWith('release:')
  )

  it('offer patch, minor, major and pre-release bumps', () => {
    expect(bumps.map(([k]) => k).sort()).toEqual([
      'release:major',
      'release:minor',
      'release:patch',
      'release:pre'
    ])
  })

  it('only edit the version files: the workflow creates the tag, never npm', () => {
    for (const [, cmd] of bumps) expect(cmd).toMatch(/^npm version .* --no-git-tag-version$/)
  })
})
