// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM script with no type declarations
import { appxVersion, manifestVersion } from './appx-version.mjs'

describe('appxVersion', () => {
  it('adds the fourth number the Store needs, always 0', () => {
    expect(appxVersion('2.3.0')).toBe('2.3.0.0')
    expect(appxVersion('10.20.30')).toBe('10.20.30.0')
  })

  // electron-builder would turn 2.3.0-beta.1 into 2.3.0.0, the same as the stable 2.3.0.
  it.each(['2.3.0-beta.1', '2.3.0-rc.0'])('refuses the pre-release %s', (version) => {
    expect(() => appxVersion(version)).toThrow(/pre-release/)
  })

  it.each(['', '2.3', 'v2.3.0', '2.3.0.1', '2.x.0'])('refuses %j, which is not x.y.z', (v) => {
    expect(() => appxVersion(v)).toThrow(/x\.y\.z/)
  })
})

describe('manifestVersion', () => {
  it('reads the Identity element’s version from an AppxManifest', () => {
    const xml = `<?xml version="1.0"?><Package xmlns="x"><Identity Name="RavenReader" ProcessorArchitecture="arm64" Publisher="CN=A" Version="2.3.0.0" /><Properties/></Package>`
    expect(manifestVersion(xml)).toBe('2.3.0.0')
  })

  it('ignores the XML declaration’s own version attribute', () => {
    expect(manifestVersion('<?xml version="1.0"?><Package><Properties/></Package>')).toBeNull()
  })
})
