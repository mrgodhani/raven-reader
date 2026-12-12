// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createStartupTrace } from './startupTrace'

describe('createStartupTrace', () => {
  it('records each mark with the time since the previous one and since the start', () => {
    const times = [100, 130, 190]
    const lines: string[] = []
    const trace = createStartupTrace({
      enabled: true,
      now: () => times.shift() ?? 0,
      log: (l) => lines.push(l)
    })
    trace.mark('ready')
    trace.mark('db')
    expect(lines).toEqual(['[startup] ready +30 ms (30 ms)', '[startup] db +60 ms (90 ms)'])
    expect(trace.marks.map((m) => m.name)).toEqual(['ready', 'db'])
  })

  it('does nothing when disabled', () => {
    const lines: string[] = []
    const trace = createStartupTrace({ enabled: false, now: () => 1, log: (l) => lines.push(l) })
    trace.mark('ready')
    expect(lines).toEqual([])
    expect(trace.marks).toEqual([])
  })
})
