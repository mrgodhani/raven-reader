// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { isolate } from './bidi'

const FSI = '\u2068'
const PDI = '\u2069'
const count = (text: string, mark: string): number => text.split(mark).length - 1

describe('isolate', () => {
  it('leaves a Latin name alone in a left-to-right sentence', () => {
    expect(isolate('Margins & Measures', 'ltr')).toBe('Margins & Measures')
  })

  it('leaves digits alone in a left-to-right sentence', () => {
    expect(isolate('1,234', 'ltr')).toBe('1,234')
  })

  it('leaves an empty string alone in a left-to-right sentence', () => {
    expect(isolate('', 'ltr')).toBe('')
  })

  it('wraps an Arabic name in a left-to-right sentence', () => {
    expect(isolate('العربية', 'ltr')).toBe(`${FSI}العربية${PDI}`)
  })

  it('wraps a Hebrew name in a left-to-right sentence', () => {
    expect(isolate('עברית', 'ltr')).toBe(`${FSI}עברית${PDI}`)
  })

  it('wraps mixed-script text in a left-to-right sentence', () => {
    expect(isolate('Foo — ‏العربية', 'ltr')).toBe(`${FSI}Foo — ‏العربية${PDI}`)
  })

  it('wraps anything in a right-to-left sentence', () => {
    expect(isolate('Margins & Measures', 'rtl')).toBe(`${FSI}Margins & Measures${PDI}`)
    expect(isolate('1,234', 'rtl')).toBe(`${FSI}1,234${PDI}`)
  })

  it('strips bidi controls, wraps, and cannot be ended early', () => {
    const forced = isolate('evil\u202Ename', 'ltr')
    expect(forced).toBe(`${FSI}evilname${PDI}`)

    const stray = isolate('Feed\u2069 name', 'ltr')
    expect(stray).toBe(`${FSI}Feed name${PDI}`)
    expect(count(stray, FSI)).toBe(1)
    expect(count(stray, PDI)).toBe(1)
  })
})
