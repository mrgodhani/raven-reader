// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createShellHandlers } from './shellIpc'

function setup(platform = 'darwin') {
  const deps = {
    openExternal: vi.fn<(url: string) => Promise<void>>(async () => {}),
    platform: () => platform,
    popupShare: vi.fn()
  }
  const sender = { id: 'win-1' }
  return { deps, handlers: createShellHandlers(deps)({ sender }), sender }
}

describe('openExternal', () => {
  it('opens a safe address and says so', async () => {
    const { deps, handlers } = setup()
    expect(await handlers.openExternal('https://site.example/a')).toBe(true)
    expect(deps.openExternal).toHaveBeenCalledWith('https://site.example/a')
  })

  it.each([5, undefined, null, 'file:///etc/passwd', 'javascript:alert(1)', 'not a url'])(
    'returns false and opens nothing for %j',
    async (url) => {
      const { deps, handlers } = setup()
      expect(await handlers.openExternal(url)).toBe(false)
      expect(deps.openExternal).not.toHaveBeenCalled()
    }
  )

  it('lets a failure to open reach the caller', async () => {
    const { deps, handlers } = setup()
    deps.openExternal.mockRejectedValueOnce(new Error('no browser'))
    await expect(handlers.openExternal('https://site.example')).rejects.toThrow('no browser')
  })
})

describe('share', () => {
  it('pops the share menu over the calling window', () => {
    const { deps, handlers, sender } = setup()
    expect(handlers.share({ title: 'Hello', url: 'https://site.example/a' })).toBe('shared')
    expect(deps.popupShare).toHaveBeenCalledWith(['Hello'], ['https://site.example/a'], sender)
  })

  it('uses an empty title when the title is not a string', () => {
    const { deps, handlers } = setup()
    handlers.share({ title: 5, url: 'https://site.example/a' })
    expect(deps.popupShare).toHaveBeenCalledWith(
      [''],
      ['https://site.example/a'],
      expect.anything()
    )
  })

  it.each(['linux', 'win32'])('is unsupported off macOS (%s)', (platform) => {
    const { deps, handlers } = setup(platform)
    expect(handlers.share({ title: 't', url: 'https://site.example/a' })).toBe('unsupported')
    expect(deps.popupShare).not.toHaveBeenCalled()
  })

  it.each([undefined, null, {}, { url: 5 }, { url: 'file:///etc/passwd' }])(
    'is unsupported for the payload %j',
    (payload) => {
      const { deps, handlers } = setup()
      expect(handlers.share(payload)).toBe('unsupported')
      expect(deps.popupShare).not.toHaveBeenCalled()
    }
  )
})
