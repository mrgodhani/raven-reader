// @vitest-environment node
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain ESM script with no type declarations
import { bundleProblems } from './store-bundle.mjs'

// The shape makeappx writes to AppxMetadata/AppxBundleManifest.xml.
const manifest = ({
  bundle = '2.4.0.0',
  packages = [
    { arch: 'x64', version: '2.4.0.0' },
    { arch: 'arm64', version: '2.4.0.0' }
  ],
  extra = ''
}: {
  bundle?: string
  packages?: Array<{ arch: string; version: string }>
  extra?: string
} = {}): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<Bundle SchemaVersion="5.0" xmlns="http://schemas.microsoft.com/appx/2013/bundle">
  <Identity Name="MeetGodhani.RavenReader" Publisher="CN=0E038B47-E663-4CC4-960B-80BE83CAE659" Version="${bundle}"/>
  <Packages>
${packages
  .map(
    (p) =>
      `    <Package Type="application" Version="${p.version}" Architecture="${p.arch}" FileName="raven-reader-2.4.0-${p.arch}.msix" Offset="61" Size="1024">
      <Resources><Resource Language="EN-US"/></Resources>
    </Package>`
  )
  .join('\n')}
${extra}
  </Packages>
</Bundle>`

describe('bundleProblems', () => {
  it('accepts a bundle of the x64 and arm64 packages at the release’s version', () => {
    expect(bundleProblems(manifest(), '2.4.0')).toEqual([])
  })

  it('reads attributes in any order', () => {
    const xml = manifest().replace(
      /<Package Type="application" Version="2.4.0.0" Architecture="x64"/,
      '<Package Architecture="x64" Version="2.4.0.0" Type="application"'
    )
    expect(bundleProblems(xml, '2.4.0')).toEqual([])
  })

  it('names a bundle version that isn’t the release’s', () => {
    expect(bundleProblems(manifest({ bundle: '2026.1220.1200.0' }), '2.4.0')).toEqual([
      'the bundle says version 2026.1220.1200.0, expected 2.4.0.0'
    ])
  })

  it('names a package whose version isn’t the release’s', () => {
    const packages = [
      { arch: 'x64', version: '2.4.0.0' },
      { arch: 'arm64', version: '2.3.0.0' }
    ]
    expect(bundleProblems(manifest({ packages }), '2.4.0')).toEqual([
      'the arm64 package says version 2.3.0.0, expected 2.4.0.0'
    ])
  })

  it('names a missing architecture', () => {
    const packages = [{ arch: 'x64', version: '2.4.0.0' }]
    expect(bundleProblems(manifest({ packages }), '2.4.0')).toEqual([
      'the bundle has the architectures x64, expected arm64 and x64'
    ])
  })

  it('names an architecture Raven doesn’t build', () => {
    const packages = [
      { arch: 'x64', version: '2.4.0.0' },
      { arch: 'arm64', version: '2.4.0.0' },
      { arch: 'x86', version: '2.4.0.0' }
    ]
    expect(bundleProblems(manifest({ packages }), '2.4.0')).toEqual([
      'the bundle has the architectures arm64, x64 and x86, expected arm64 and x64'
    ])
  })

  it('ignores resource packages, which carry no architecture of their own', () => {
    const extra = `    <Package Type="resource" Version="2.4.0.0" ResourceId="split.language-fr" FileName="fr.msix" Offset="1" Size="2"/>`
    expect(bundleProblems(manifest({ extra }), '2.4.0')).toEqual([])
  })

  it('names a manifest with no bundle identity', () => {
    expect(bundleProblems('<?xml version="1.0"?><Bundle><Packages/></Bundle>', '2.4.0')).toEqual([
      'the bundle says version null, expected 2.4.0.0',
      'the bundle has the architectures none, expected arm64 and x64'
    ])
  })

  // The Store package can't express a pre-release (appx-version.mjs), so neither can the bundle.
  it('refuses a pre-release version', () => {
    expect(() => bundleProblems(manifest(), '2.4.0-beta.1')).toThrow(/pre-release/)
  })
})
