import { toast } from 'vue-sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { announceLibraryProblem } from './saveNotice'

vi.mock('vue-sonner', () => ({ toast: { error: vi.fn() } }))

beforeEach(() => vi.mocked(toast.error).mockClear())

describe('announceLibraryProblem', () => {
  it('shows a notice that stays until dismissed when the library was recovered', async () => {
    await announceLibraryProblem(async () => ({
      kind: 'corrupt',
      keptAs: '/data/raven.db.corrupt-1'
    }))
    expect(toast.error).toHaveBeenCalledTimes(1)
    const [title, options] = vi.mocked(toast.error).mock.calls[0]
    expect(title).toBe('Your library file was damaged')
    expect(options).toMatchObject({ id: 'library-problem', duration: Infinity })
    expect(options?.description).toContain('/data/raven.db.corrupt-1')
  })

  it('says nothing when the library opened normally', async () => {
    await announceLibraryProblem(async () => null)
    expect(toast.error).not.toHaveBeenCalled()
  })
})
