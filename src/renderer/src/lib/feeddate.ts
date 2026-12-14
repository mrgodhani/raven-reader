/**
 * Reading the dates feeds publish. Feeds write dates in RFC 822/2822 (often with a zone
 * abbreviation or a local-language month), in ISO 8601, or in a mix. Everything is parsed
 * explicitly and ends in `Date.UTC`: the machine's own time zone never matters, and a date
 * without a zone is read as UTC. `Date.parse`'s lenient fallback is not used.
 */

const DAY = 86_400_000
const EARLIEST = Date.UTC(1990, 0, 1)

/** Minutes east of UTC. */
const ZONES: Record<string, number> = {
  z: 0,
  ut: 0,
  utc: 0,
  gmt: 0,
  wet: 0,
  west: 60,
  bst: 60,
  cet: 60,
  cest: 120,
  mez: 60,
  mesz: 120,
  eet: 120,
  eest: 180,
  msk: 180,
  // IST is ambiguous (India, Ireland, Israel). Feeds that write the abbreviation are far more
  // often Indian, so it is read as India Standard Time, +05:30.
  ist: 330,
  jst: 540,
  kst: 540,
  sgt: 480,
  hkt: 480,
  awst: 480,
  acst: 570,
  acdt: 630,
  aest: 600,
  aedt: 660,
  nzst: 720,
  nzdt: 780,
  est: -300,
  edt: -240,
  cst: -360,
  cdt: -300,
  mst: -420,
  mdt: -360,
  pst: -480,
  pdt: -420
}

/** Month names and abbreviations, lower-case with accents removed, to a month 1 to 12. */
const MONTHS: Record<string, number> = {}
const monthNames: [number, string][] = [
  [1, 'jan janvier janeiro january januar ene enero gen gennaio januari janv'],
  [2, 'feb fev fevr fevrier fevereiro february februar febrero febbraio februari'],
  [3, 'mar mrt maart marz maerz mars marzo marco march'],
  [4, 'apr avr abr april avril abril aprile'],
  [5, 'may mai mei mayo maio mag maggio'],
  [6, 'jun juin junio junho june juni giu giugno'],
  [7, 'jul juil juillet julio julho july juli lug luglio'],
  [8, 'aug ago agosto august aout agost'],
  [9, 'sep sept set septembre septiembre setembro september settembre'],
  [10, 'oct okt out ott octobre octubre outubro october oktober ottobre'],
  [11, 'nov novembre noviembre novembro november'],
  [12, 'dec dez dic decembre diciembre dezembro december dezember dicembre']
]
for (const [n, names] of monthNames) for (const name of names.split(' ')) MONTHS[name] = n

const ISO =
  /^(\d{4})-(\d{2})-(\d{2})(?:[t ]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?)?\s*(z|utc|gmt|[+-]\d{2}(?::?\d{2})?)?$/
const RFC =
  /^(?:[a-z]+\.?,?\s+)?(\d{1,2})[\s-]+([a-z]+)\.?[\s-]+(\d{2,4})(?:[\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*([+-]\d{2}:?\d{2}|[a-z]+)?$/

function offsetMinutes(zone: string | undefined): number | null {
  if (!zone) return 0
  const numeric = /^([+-])(\d{2}):?(\d{2})?$/.exec(zone)
  if (numeric) {
    const minutes = Number(numeric[2]) * 60 + Number(numeric[3] ?? 0)
    return numeric[1] === '-' ? -minutes : minutes
  }
  return ZONES[zone] ?? null
}

function build(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  millis: number,
  zone: string | undefined,
  now: number
): string {
  const offset = offsetMinutes(zone)
  if (offset === null) return ''
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 60) return ''
  const local = Date.UTC(year, month - 1, day, hour, minute, Math.min(second, 59), millis)
  // Date.UTC rolls 30 Feb over to March; a day that did not survive the round trip is invalid.
  if (new Date(local).getUTCDate() !== day) return ''
  const time = local - offset * 60_000
  if (time < EARLIEST || time > now + DAY) return ''
  return new Date(time).toISOString()
}

/**
 * A feed date as an ISO string, or '' when it can't be read, is before 1990 or is more than a
 * day after `now`. Never throws.
 */
export function parseFeedDate(value: string, now: number = Date.now()): string {
  if (typeof value !== 'string') return ''
  try {
    const s = value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
    if (!s || s.length > 100) return ''

    const iso = ISO.exec(s)
    if (iso) {
      const millis = iso[7] ? Math.floor(Number(`0.${iso[7]}`) * 1000) : 0
      return build(
        Number(iso[1]),
        Number(iso[2]),
        Number(iso[3]),
        Number(iso[4] ?? 0),
        Number(iso[5] ?? 0),
        Number(iso[6] ?? 0),
        millis,
        iso[8],
        now
      )
    }

    const rfc = RFC.exec(s)
    if (rfc) {
      const month = MONTHS[rfc[2]]
      if (!month) return ''
      let year = Number(rfc[3])
      if (rfc[3].length === 2) year += year < 70 ? 2000 : 1900
      else if (rfc[3].length === 3) year += 1900
      return build(
        year,
        month,
        Number(rfc[1]),
        Number(rfc[4] ?? 0),
        Number(rfc[5] ?? 0),
        Number(rfc[6] ?? 0),
        0,
        rfc[7],
        now
      )
    }
    return ''
  } catch {
    return ''
  }
}
