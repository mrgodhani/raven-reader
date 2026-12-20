import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import type { RavenApi } from '@shared/types'
import { isMac, isWindows } from '@/composables/useApp'
import { setSessionLanguage } from '@/composables/useI18n'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'
import { WINDOW_CASES } from '@/test/windowInset'
import { useWindowControls, windowControlsInset, type WindowInset } from './useWindowControls'

const fakePlatform = vi.hoisted(() => ({ value: null as RavenApi['platform'] | null }))
vi.mock('@/lib/backend', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/backend')>()
  return { ...real, platform: () => fakePlatform.value ?? real.platform() }
})

useI18nTestReset()
afterEach(() => {
  fakePlatform.value = null
})

const NONE: WindowInset = { band: undefined, start: undefined, end: undefined }

describe('isMac and isWindows', () => {
  it.each([
    ['darwin', true, false],
    ['win32', false, true],
    ['linux', false, false],
    ['web', false, false]
  ] as const)('on %s', (name, mac, windows) => {
    fakePlatform.value = name
    expect(isMac()).toBe(mac)
    expect(isWindows()).toBe(windows)
  })
})

describe('windowControlsInset', () => {
  // The macOS traffic lights sit at the physical top-left and need 80 px across, 38 px down.
  const expected = ({ platform, dir, focus }: (typeof WINDOW_CASES)[number]): WindowInset => {
    if (platform !== 'darwin') return NONE
    // Right to left: the reading pane's top bar ends at that corner, Focus or not.
    if (dir === 'rtl') return { band: undefined, start: undefined, end: '80px' }
    // Left to right: the sidebar is under them, until Focus hides it and the bar starts there.
    return { band: '38px', start: focus ? '80px' : undefined, end: undefined }
  }

  it.each(WINDOW_CASES)('$platform $dir, Focus $focus', (c) => {
    expect(windowControlsInset(c.platform, c.dir, c.focus)).toEqual(expected(c))
  })

  it('leaves a plain browser (dev:web) with no inset', () => {
    expect(windowControlsInset('web', 'ltr', true)).toEqual(NONE)
  })
})

describe('useWindowControls', () => {
  const probe = () => {
    let inset: ReturnType<typeof useWindowControls> | undefined
    mount(
      defineComponent({
        setup() {
          inset = useWindowControls()
          return () => h('div')
        }
      })
    )
    return inset!
  }

  it('answers for the platform, the interface direction and Focus, and follows them', async () => {
    fakePlatform.value = 'darwin'
    const inset = probe()
    expect(inset.value).toEqual({ band: '38px', start: undefined, end: undefined })

    useUiStore().focus = true
    await nextTick()
    expect(inset.value).toEqual({ band: '38px', start: '80px', end: undefined })

    await setSessionLanguage('ar')
    await nextTick()
    expect(inset.value).toEqual({ band: undefined, start: undefined, end: '80px' })
  })

  it('gives Linux nothing, whatever the direction or Focus', async () => {
    fakePlatform.value = 'linux'
    const inset = probe()
    useUiStore().focus = true
    await setSessionLanguage('ar')
    await nextTick()
    expect(inset.value).toEqual(NONE)
  })

  it('gives Windows nothing yet (its caption-button inset comes later)', () => {
    fakePlatform.value = 'win32'
    expect(probe().value).toEqual(NONE)
  })
})
