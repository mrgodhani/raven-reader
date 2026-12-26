import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'vue-sonner'
import { useSettingsStore } from '@/stores/settings'
import { openManagedAccount, restoreServices } from '@/test/managedAccount'
import type { ChangeOutcome } from './useChanges'
import { useSaving } from './useSaving'

vi.mock('vue-sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
}))

const open = ref(true)
let w: VueWrapper
let saving: ReturnType<typeof useSaving>
let answer: (outcome: ChangeOutcome) => void
let result: Promise<ChangeOutcome>

beforeEach(async () => {
  vi.clearAllMocks()
  await openManagedAccount({ service: 'feedbin' })
  open.value = true
  w = mount(
    defineComponent(() => {
      saving = useSaving(open)
      return () => h('div')
    })
  )
  result = saving.save(() => new Promise((resolve) => (answer = resolve)))
})
afterEach(() => {
  w.unmount()
  restoreServices()
})

describe('useSaving', () => {
  it('gives the dialog the answer while it is open', async () => {
    expect(saving.isSaving.value).toBe(true)
    answer('name-comma')
    expect(await result).toBe('name-comma')
    expect(saving.isSaving.value).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each([
    ['closed', async () => void (open.value = false)],
    ['gone with its page', async () => w.unmount()]
  ])('says a problem in a message once the dialog is %s', async (_, leave) => {
    await leave()
    await flushPromises()
    answer('name-comma')
    expect(await result).toBe('cancelled')
    expect(toast.error).toHaveBeenCalledWith('Folder names on Feedbin can’t contain commas.')
  })

  it('says nothing more when it was saved after all', async () => {
    open.value = false
    await flushPromises()
    answer('saved')
    expect(await result).toBe('cancelled')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('names the account the change was for, and is quiet once that was removed', async () => {
    const settings = useSettingsStore()
    open.value = false
    settings.state.account = 'local'
    await flushPromises()
    answer('name-comma')
    await result
    expect(toast.error).toHaveBeenCalledWith('Folder names on Feedbin can’t contain commas.')

    open.value = true
    settings.state.account = 'feedbin-1'
    await flushPromises()
    result = saving.save(() => new Promise((resolve) => (answer = resolve)))
    open.value = false
    settings.state.account = 'local'
    settings.state.accounts = []
    await flushPromises()
    answer('name-comma')
    await result
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})
