// Draws Raven Reader's Windows icons and Microsoft Store tiles from the 1024 px master
// (build/icon.png), in plain Node so it runs on any OS with no image tools:
//
//   node scripts/windows-assets.mjs
//
// It writes build/icon.ico (the app), resources/icon.ico (the tray) and build/appx/* (the Store
// package's tiles, at every scale Windows asks for). The output is committed; run this again
// only when the master icon changes. spec/SPEC-windows-store.md, task W2.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** @typedef {{ width: number, height: number, data: Uint8Array }} Image RGBA, 8 bits a channel */

// ---- PNG -----------------------------------------------------------------------------------

/** @param {Buffer} buf @returns {{ width: number, height: number }} */
export function pngSize(buf) {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG')
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

/**
 * Reads an 8-bit RGBA, non-interlaced PNG, the only kind the master is. Anything else is refused.
 * @param {Buffer} buf @returns {Image}
 */
export function decodePng(buf) {
  const { width, height } = pngSize(buf)
  const ihdr = buf.subarray(16, 29)
  const [bitDepth, colorType, , , interlace] = ihdr.subarray(8)
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error('PNG must be 8-bit RGBA and not interlaced')
  }
  const idat = []
  for (let at = 8; at < buf.length;) {
    const length = buf.readUInt32BE(at)
    const type = buf.toString('latin1', at + 4, at + 8)
    if (type === 'IDAT') idat.push(buf.subarray(at + 8, at + 8 + length))
    if (type === 'IEND') break
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * 4
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const out = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? data[out + x - 4] : 0
      const b = y > 0 ? data[out - stride + x] : 0
      const c = x >= 4 && y > 0 ? data[out - stride + x - 4] : 0
      let v = line[x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (filter !== 0) throw new Error(`PNG row ${y} has an unknown filter ${filter}`)
      data[out + x] = v & 0xff
    }
  }
  return { width, height, data }
}

/** @param {string} type @param {Buffer} body */
function chunk(type, body) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(body.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0)
  return Buffer.concat([head, body, crc])
}

/** @param {Image} img @returns {Buffer} */
export function encodePng({ width, height, data }) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const stride = width * 4
  const raw = Buffer.alloc(height * (stride + 1))
  // Filter "Sub" on every row: small files for flat icon art, and simple to write.
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 1
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? data[y * stride + x - 4] : 0
      raw[y * (stride + 1) + 1 + x] = (data[y * stride + x] - left) & 0xff
    }
  }
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

// ---- Drawing -------------------------------------------------------------------------------

/**
 * One axis of an area-average resample: each output sample is the overlap-weighted mean of the
 * input samples it covers. Works on premultiplied channels, so transparency adds no dark fringe.
 * @param {Float64Array} src @param {number} n input length @param {number} m output length
 * @param {number} count lines @param {number} step distance between samples within a line
 * @param {number} lineStep distance between lines
 */
function resampleAxis(src, n, m, count, step, lineStep, outStep, outLineStep) {
  const out = new Float64Array((count - 1) * outLineStep + (m - 1) * outStep + 4)
  const scale = n / m
  for (let line = 0; line < count; line++) {
    for (let i = 0; i < m; i++) {
      const start = i * scale
      const end = start + scale
      const acc = [0, 0, 0, 0]
      for (let j = Math.floor(start); j < Math.min(n, Math.ceil(end)); j++) {
        const w = Math.min(end, j + 1) - Math.max(start, j)
        const at = line * lineStep + j * step
        for (let k = 0; k < 4; k++) acc[k] += src[at + k] * w
      }
      const at = line * outLineStep + i * outStep
      for (let k = 0; k < 4; k++) out[at + k] = acc[k] / scale
    }
  }
  return out
}

/** @param {Image} img @param {number} width @param {number} height @returns {Image} */
export function resize(img, width, height) {
  const pre = new Float64Array(img.width * img.height * 4)
  for (let i = 0; i < pre.length; i += 4) {
    const a = img.data[i + 3] / 255
    pre[i] = img.data[i] * a
    pre[i + 1] = img.data[i + 1] * a
    pre[i + 2] = img.data[i + 2] * a
    pre[i + 3] = img.data[i + 3]
  }
  // Rows first (width), then columns (height).
  const rows = resampleAxis(pre, img.width, width, img.height, 4, img.width * 4, 4, width * 4)
  const both = resampleAxis(rows, img.height, height, width, width * 4, 4, width * 4, 4)
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    const alpha = both[i + 3]
    data[i + 3] = Math.round(alpha)
    if (alpha > 0) {
      for (let k = 0; k < 3; k++)
        data[i + k] = Math.round(Math.min(255, (both[i + k] * 255) / alpha))
    }
  }
  return { width, height, data }
}

/**
 * The master drawn into a transparent canvas, centred, as a square `box` px on a side.
 * @param {Image} master @param {number} width @param {number} height @param {number} box
 */
function placed(master, width, height, box) {
  const icon = resize(master, box, box)
  const data = new Uint8Array(width * height * 4)
  const left = Math.round((width - box) / 2)
  const top = Math.round((height - box) / 2)
  for (let y = 0; y < box; y++) {
    data.set(icon.data.subarray(y * box * 4, (y + 1) * box * 4), ((top + y) * width + left) * 4)
  }
  return { width, height, data }
}

// ---- ICO -----------------------------------------------------------------------------------

/** A 32-bit DIB frame (BGRA, bottom-up, with the AND mask an ICO frame carries). @param {Image} img */
function dibFrame({ width, height, data }) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(width, 4)
  header.writeInt32LE(height * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  const pixels = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = ((height - 1 - y) * width + x) * 4
      const to = (y * width + x) * 4
      pixels[to] = data[from + 2]
      pixels[to + 1] = data[from + 1]
      pixels[to + 2] = data[from]
      pixels[to + 3] = data[from + 3]
    }
  }
  const maskStride = Math.ceil(width / 32) * 4
  return Buffer.concat([header, pixels, Buffer.alloc(maskStride * height)])
}

/**
 * An ICO file holding each frame: DIB for the small ones (read by every Windows API), PNG for 256.
 * @param {Image[]} frames
 */
export function encodeIco(frames) {
  const bodies = frames.map((f) => (f.width >= 256 ? encodePng(f) : dibFrame(f)))
  const dir = Buffer.alloc(6 + 16 * frames.length)
  dir.writeUInt16LE(1, 2)
  dir.writeUInt16LE(frames.length, 4)
  let offset = dir.length
  frames.forEach((f, i) => {
    const at = 6 + 16 * i
    dir[at] = f.width >= 256 ? 0 : f.width
    dir[at + 1] = f.height >= 256 ? 0 : f.height
    dir.writeUInt16LE(1, at + 4)
    dir.writeUInt16LE(32, at + 6)
    dir.writeUInt32LE(bodies[i].length, at + 8)
    dir.writeUInt32LE(offset, at + 12)
    offset += bodies[i].length
  })
  return Buffer.concat([dir, ...bodies])
}

/** The frame sizes an ICO file lists, in order. @param {Buffer} buf */
export function icoSizes(buf) {
  return Array.from({ length: buf.readUInt16LE(4) }, (_, i) => buf[6 + 16 * i] || 256)
}

// ---- The asset list ------------------------------------------------------------------------

const SCALES = [100, 125, 150, 200, 400]
const TARGET_SIZES = [16, 24, 32, 48, 256]
/**
 * How much of a tile's height the icon takes. The master already keeps a 9 % margin round its
 * disc, so the small logos use it whole; the Start tiles leave room, as Windows' own apps do.
 */
const TILE_ICON = 0.66

/** @type {{ file: string, width: number, height: number, box: number }[]} */
const PLAN = [
  ...SCALES.map((s) => logo('StoreLogo', 50, s)),
  ...SCALES.map((s) => logo('Square44x44Logo', 44, s)),
  ...TARGET_SIZES.flatMap((size) => [
    { file: `Square44x44Logo.targetsize-${size}.png`, width: size, height: size, box: size },
    {
      file: `Square44x44Logo.targetsize-${size}_altform-unplated.png`,
      width: size,
      height: size,
      box: size
    }
  ]),
  ...SCALES.map((s) => tile('Square150x150Logo', 150, 150, s)),
  ...SCALES.map((s) => tile('Wide310x150Logo', 310, 150, s))
].map((a) => ({ ...a, file: `build/appx/${a.file}` }))

function logo(name, size, scale) {
  const px = Math.round((size * scale) / 100)
  return { file: `${name}.scale-${scale}.png`, width: px, height: px, box: px }
}

function tile(name, width, height, scale) {
  const w = Math.round((width * scale) / 100)
  const h = Math.round((height * scale) / 100)
  return { file: `${name}.scale-${scale}.png`, width: w, height: h, box: Math.round(h * TILE_ICON) }
}

/** Every PNG this script writes, with its size: the test checks the committed files against it. */
export const ASSETS = Object.fromEntries(
  PLAN.map(({ file, width, height }) => [file, { width, height }])
)

const APP_ICO = [16, 20, 24, 32, 40, 48, 64, 256]
const TRAY_ICO = [16, 20, 24, 32]

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const master = decodePng(readFileSync(join(root, 'build', 'icon.png')))
  for (const { file, width, height, box } of PLAN) {
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, encodePng(placed(master, width, height, box)))
  }
  const frames = (sizes) => sizes.map((s) => resize(master, s, s))
  writeFileSync(join(root, 'build', 'icon.ico'), encodeIco(frames(APP_ICO)))
  writeFileSync(join(root, 'resources', 'icon.ico'), encodeIco(frames(TRAY_ICO)))
  console.log(`Wrote ${PLAN.length} tiles, build/icon.ico and resources/icon.ico.`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
