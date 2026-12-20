// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ASSETS,
  decodePng,
  encodeIco,
  encodePng,
  icoSizes,
  pngSize,
  resize
  // @ts-expect-error plain ESM script with no type declarations
} from './windows-assets.mjs'

type Image = { width: number; height: number; data: Uint8Array }

const solid = (width: number, height: number, rgba: number[]): Image => {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i)
  return { width, height, data }
}
const pixel = (img: Image, x: number, y: number): number[] =>
  Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4))

describe('PNG', () => {
  it('round-trips an RGBA image', () => {
    const img = solid(3, 2, [10, 20, 30, 40])
    img.data.set([255, 0, 0, 255], 4)
    const back = decodePng(encodePng(img))
    expect(back.width).toBe(3)
    expect(back.height).toBe(2)
    expect(Array.from(back.data)).toEqual(Array.from(img.data))
  })

  it('decodes the 1024 px master icon', () => {
    const master = decodePng(readFileSync(resolve(__dirname, '..', 'build', 'icon.png')))
    expect([master.width, master.height]).toEqual([1024, 1024])
    // The corner is transparent and the centre is the opaque disc.
    expect(pixel(master, 0, 0)[3]).toBe(0)
    expect(pixel(master, 512, 512)[3]).toBe(255)
  })

  it('refuses a PNG it cannot read, rather than guessing', () => {
    expect(() => decodePng(Buffer.from('not a png'))).toThrow(/PNG/)
  })
})

describe('resize', () => {
  it('keeps a flat colour flat', () => {
    expect(pixel(resize(solid(64, 64, [47, 111, 235, 255]), 7, 7), 3, 3)).toEqual([
      47, 111, 235, 255
    ])
  })

  it('averages with alpha, so transparent pixels add no dark fringe', () => {
    const img = solid(2, 1, [0, 0, 0, 0])
    img.data.set([200, 100, 50, 255], 0)
    // Half covered: the colour stays the covered pixel's, at half opacity.
    expect(pixel(resize(img, 1, 1), 0, 0)).toEqual([200, 100, 50, 128])
  })
})

describe('ICO', () => {
  it('lists every frame at its size', () => {
    const frames = [16, 32, 256].map((s) => solid(s, s, [1, 2, 3, 255]))
    expect(icoSizes(encodeIco(frames))).toEqual([16, 32, 256])
  })
})

describe('the committed Windows assets', () => {
  const root = resolve(__dirname, '..')

  it.each(Object.entries(ASSETS) as [string, { width: number; height: number }][])(
    '%s is %o',
    (file, { width, height }) => {
      expect(pngSize(readFileSync(resolve(root, file)))).toEqual({ width, height })
    }
  )

  it('build/icon.ico holds a frame for every size from 16 to 256 px', () => {
    expect(icoSizes(readFileSync(resolve(root, 'build/icon.ico')))).toEqual([
      16, 20, 24, 32, 40, 48, 64, 256
    ])
  })

  it('resources/icon.ico holds the tray sizes for 100 to 200 % scaling', () => {
    expect(icoSizes(readFileSync(resolve(root, 'resources/icon.ico')))).toEqual([16, 20, 24, 32])
  })

  it('names each Store tile the way electron-builder and Windows expect', () => {
    const names = Object.keys(ASSETS).map((f) => f.replace('build/appx/', ''))
    for (const base of ['StoreLogo', 'Square44x44Logo', 'Square150x150Logo', 'Wide310x150Logo']) {
      expect(names.some((n) => n.startsWith(`${base}.scale-`))).toBe(true)
    }
    for (const size of [16, 24, 32, 48, 256]) {
      expect(names).toContain(`Square44x44Logo.targetsize-${size}.png`)
      expect(names).toContain(`Square44x44Logo.targetsize-${size}_altform-unplated.png`)
    }
  })
})
