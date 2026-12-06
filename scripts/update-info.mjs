// Reads and writes the update metadata electron-builder publishes for electron-updater
// (latest-mac.yml, latest-linux.yml, latest-linux-arm64.yml). The release job runs without
// `npm ci`, so this is a dependency-free reader for that one fixed shape: top-level scalars and
// a `files` list of flat maps. Anything else is refused rather than guessed at.

const NUMBER_KEYS = new Set(['size', 'blockMapSize'])
const KEY = /^[A-Za-z][A-Za-z0-9]*$/

function scalar(raw, key, lineNo) {
  const text = raw.trim()
  if (text.startsWith("'")) {
    if (text.length < 2 || !text.endsWith("'")) throw new Error(`line ${lineNo}: unclosed quote`)
    return text.slice(1, -1).replace(/''/g, "'")
  }
  if (text.startsWith('"')) return JSON.parse(text)
  if (text === '' || /^[|>[{&*!%@`#]/.test(text)) {
    throw new Error(`line ${lineNo}: unsupported value for "${key}"`)
  }
  if (NUMBER_KEYS.has(key)) {
    const n = Number(text)
    if (!Number.isSafeInteger(n) || n < 0) throw new Error(`line ${lineNo}: "${key}" is not a size`)
    return n
  }
  return text
}

function pair(text, lineNo) {
  const at = text.indexOf(':')
  const key = at > 0 ? text.slice(0, at) : ''
  if (!KEY.test(key)) throw new Error(`line ${lineNo}: expected "key: value"`)
  const rest = text.slice(at + 1)
  if (rest !== '' && !rest.startsWith(' ')) throw new Error(`line ${lineNo}: expected "key: value"`)
  return [key, rest]
}

/**
 * @param {string} text the contents of a latest*.yml file
 * @returns {{ version: string, files: Array<Record<string, string | number>>, [key: string]: unknown }}
 */
export function parseUpdateInfo(text) {
  const info = {}
  let files = null
  let current = null
  const lines = text.split(/\r?\n/)
  lines.forEach((line, index) => {
    const lineNo = index + 1
    if (line.trim() === '') return
    const item = /^ {2}- (.*)$/.exec(line)
    const more = /^ {4}(\S.*)$/.exec(line)
    if (item || more) {
      if (!files) throw new Error(`line ${lineNo}: list item outside "files"`)
      if (more && !current) throw new Error(`line ${lineNo}: field outside a file entry`)
      const [key, raw] = pair((item ?? more)[1], lineNo)
      if (item) files.push((current = {}))
      current[key] = scalar(raw, key, lineNo)
      return
    }
    if (/^\s/.test(line)) throw new Error(`line ${lineNo}: unexpected indentation`)
    const [key, raw] = pair(line, lineNo)
    current = null
    if (key === 'files') {
      if (raw.trim() !== '' && raw.trim() !== '[]') throw new Error(`line ${lineNo}: bad "files"`)
      files = info.files = []
      return
    }
    files = null
    info[key] = scalar(raw, key, lineNo)
  })
  if (typeof info.version !== 'string' || info.version === '') throw new Error('no "version"')
  if (!Array.isArray(info.files)) throw new Error('no "files" list')
  for (const file of info.files) {
    if (typeof file.url !== 'string' || typeof file.sha512 !== 'string') {
      throw new Error('a file entry has no url or sha512')
    }
  }
  return info
}

const value = (v) => (typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`)

/** Writes `info` in the same shape; every string is quoted so YAML can't read it as a number. */
export function stringifyUpdateInfo(info) {
  const out = []
  for (const [key, v] of Object.entries(info)) {
    if (key !== 'files') {
      out.push(`${key}: ${value(v)}`)
      continue
    }
    if (v.length === 0) {
      out.push('files: []')
      continue
    }
    out.push('files:')
    for (const file of v) {
      Object.entries(file).forEach(([k, fv], i) => {
        out.push(`${i === 0 ? '  - ' : '    '}${k}: ${value(fv)}`)
      })
    }
  }
  return `${out.join('\n')}\n`
}
