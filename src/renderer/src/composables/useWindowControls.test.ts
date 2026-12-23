import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import type { RavenApi } from '@shared/types'
import { isMac, isWindows } from '@/composables/useApp'
import { setSessionLanguage } from '@/composables/useI18n'
import { useUiStore } from '@/stores/ui'
import { useI18nTestReset } from '@/test/i18nSetup'
import { WIN32_BAND, WIN32_INLINE, WINDOW_CASES } from '@/test/windowInset'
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

const NONE: WindowInset = { band: undefined, start: undefined, end: undefined, header: undefined }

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
  const expected = ({ platform, dir, focus }: (typeof WINDOW_CASES)[number]): WindowInset => {
    if (platform === 'darwin') {
      // The macOS traffic lights sit at the physical top-left and need 96 px across, 38 px down.
      // Right to left: the reading pane's top bar ends at that corner, Focus or not.
      if (dir === 'rtl') return { ...NONE, end: '96px' }
      // Left to right: the sidebar is under them, until Focus hides it and the bar starts there.
      return { ...NONE, band: '38px', start: focus ? '96px' : undefined }
    }
    if (platform === 'win32') {
      // Windows' caption buttons sit at the physical top-right in both directions.
      // Left to right that is the inline end: the reading pane's bar (Focus or not) and the
      // Settings content header clear them; the sidebar is nowhere near.
      if (dir === 'ltr') {
        return { band: undefined, start: undefined, end: WIN32_INLINE, header: WIN32_BAND }
      }
      // Right to left it is the inline start, where the sidebar and the Settings navigation are:
      // they get a band. Focus hides the sidebar, so the reader's bar starts at that corner.
      return {
        band: WIN32_BAND,
        start: focus ? WIN32_INLINE : undefined,
        end: undefined,
        header: undefined
      }
    }
    return NONE
  }

  it.each(WINDOW_CASES)('$platform $dir, Focus $focus', (c) => {
    expect(windowControlsInset(c.platform, c.dir, c.focus)).toStrictEqual(expected(c))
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
    expect(inset.value).toEqual({ band: '38px', start: '96px', end: undefined })

    await setSessionLanguage('ar')
    await nextTick()
    expect(inset.value).toEqual({ band: undefined, start: undefined, end: '96px' })
  })

  it('gives Linux nothing, whatever the direction or Focus', async () => {
    fakePlatform.value = 'linux'
    const inset = probe()
    useUiStore().focus = true
    await setSessionLanguage('ar')
    await nextTick()
    expect(inset.value).toEqual(NONE)
  })

  it('gives Windows the end inset in left to right, and the band in right to left', async () => {
    fakePlatform.value = 'win32'
    const inset = probe()
    expect(inset.value).toEqual({ end: WIN32_INLINE, header: WIN32_BAND })

    useUiStore().focus = true
    await nextTick()
    expect(inset.value).toEqual({ end: WIN32_INLINE, header: WIN32_BAND })

    await setSessionLanguage('ar')
    await nextTick()
    expect(inset.value).toEqual({ band: WIN32_BAND, start: WIN32_INLINE })

    useUiStore().focus = false
    await nextTick()
    expect(inset.value).toEqual({ band: WIN32_BAND })
  })
})
