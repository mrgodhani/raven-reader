import { describe, expect, it, vi } from 'vitest'
import { createSaveErrorReporter, describeSaveError } from './saveErrors'

describe('createSaveErrorReporter', () => {
  it('tells the reader once, then stays quiet for a minute', () => {
    const notify = vi.fn()
    let now = 0
    const report = createSaveErrorReporter(notify, () => now)
    report(new Error('Document too large'))
    report(new Error('Document too large'))
    expect(notify).toHaveBeenCalledTimes(1)
    now = 61_000
    report(new Error('disk full'))
    expect(notify).toHaveBeenCalledTimes(2)
  })
})

describe('describeSaveError', () => {
  it('says plainly that changes are not being kept when the library is over the size limit', () => {
    const notice = describeSaveError(
      new Error("Error invoking remote method 'store:write': Error: Document too large")
    )
    expect(notice.title).toBe('Your library is too large to save')
    expect(notice.description).toMatch(/won’t be kept after you quit/)
    expect(notice.persistent).toBe(true)
  })

  it('never promises a retry it cannot guarantee', () => {
    const notice = describeSaveError(new Error('EACCES: permission denied'))
    expect(notice.title).toBe('Couldn’t save your changes')
    expect(notice.description).not.toMatch(/try again/i)
    expect(notice.description).toMatch(/may not be kept after you quit/)
  })
})
