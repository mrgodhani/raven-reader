// @vitest-environment node
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createOpmlHandlers, type OpmlDeps } from './opmlIpc'

const t = ((key: string) => key) as OpmlDeps['t']

function setup(overrides: Partial<OpmlDeps> = {}) {
  const win = { name: 'window' }
  const base = {
    windowFor: vi.fn((sender: unknown) => (sender === 'none' ? undefined : win)),
    showOpenDialog: vi.fn<OpmlDeps['showOpenDialog']>(async () => ({
      canceled: false,
      filePaths: ['/tmp/in.opml']
    })),
    showSaveDialog: vi.fn<OpmlDeps['showSaveDialog']>(async () => ({
      canceled: false,
      filePath: '/tmp/out.opml'
    })),
    t,
    downloadsPath: vi.fn(() => '/downloads'),
    readTextFile: vi.fn(async (path: string) => ({
      ok: true as const,
      name: path,
      text: '<opml/>'
    })),
    writeTextFile: vi.fn<OpmlDeps['writeTextFile']>(async (path) => ({ ok: true as const, path })),
    showItemInFolder: vi.fn()
  }
  const deps = { ...base, ...overrides } as typeof base
  return { deps, win, create: createOpmlHandlers(deps) }
}

describe('opml open', () => {
  it('shows the dialog over the calling window and reads the chosen file', async () => {
    const { deps, win, create } = setup()
    expect(await create({ sender: 'a' }).open()).toEqual({
      ok: true,
      name: '/tmp/in.opml',
      text: '<opml/>'
    })
    expect(deps.showOpenDialog.mock.calls[0][0]).toBe(win)
    expect(deps.readTextFile).toHaveBeenCalledWith('/tmp/in.opml')
  })

  it('falls back to a dialog without a window', async () => {
    const { deps, create } = setup()
    await create({ sender: 'none' }).open()
    expect(deps.showOpenDialog.mock.calls[0][0]).toBeUndefined()
  })

  it.each([
    { canceled: true, filePaths: ['/tmp/in.opml'] },
    { canceled: false, filePaths: [] as string[] }
  ])('reports canceled for %j and reads nothing', async (picked) => {
    const { deps, create } = setup({ showOpenDialog: vi.fn(async () => picked) })
    expect(await create({ sender: 'a' }).open()).toEqual({ ok: false, error: 'canceled' })
    expect(deps.readTextFile).not.toHaveBeenCalled()
  })
})

describe('opml save', () => {
  it('writes the text to the chosen path', async () => {
    const { deps, win, create } = setup()
    expect(await create({ sender: 'a' }).save('<opml/>', 'subs.opml')).toEqual({
      ok: true,
      path: '/tmp/out.opml'
    })
    expect(deps.writeTextFile).toHaveBeenCalledWith('/tmp/out.opml', '<opml/>')
    expect(deps.showSaveDialog.mock.calls[0][0]).toBe(win)
    // The OS's own separator: \downloads\subs.opml on Windows.
    expect(deps.showSaveDialog.mock.calls[0][1]).toMatchObject({
      defaultPath: join('/downloads', 'subs.opml')
    })
  })

  it('falls back to a dialog without a window', async () => {
    const { deps, create } = setup()
    await create({ sender: 'none' }).save('<opml/>', 'subs.opml')
    expect(deps.showSaveDialog.mock.calls[0][0]).toBeUndefined()
  })

  it('refuses a non-string or over-20-MB text before any dialog', async () => {
    const { deps, create } = setup()
    const h = create({ sender: 'a' })
    expect(await h.save(5, 'x')).toEqual({ ok: false, error: 'unwritable' })
    expect(await h.save('x'.repeat(20 * 1024 * 1024 + 1), 'x')).toEqual({
      ok: false,
      error: 'unwritable'
    })
    expect(deps.showSaveDialog).not.toHaveBeenCalled()
    expect(await h.save('x'.repeat(20 * 1024 * 1024), 'x')).toMatchObject({ ok: true })
  })

  it.each([
    { canceled: true, filePath: '/tmp/out.opml' },
    { canceled: false, filePath: undefined }
  ])('reports canceled for %j and writes nothing', async (target) => {
    const { deps, create } = setup({ showSaveDialog: vi.fn(async () => target) })
    expect(await create({ sender: 'a' }).save('<opml/>', 'x')).toEqual({
      ok: false,
      error: 'canceled'
    })
    expect(deps.writeTextFile).not.toHaveBeenCalled()
  })

  it('passes a failed write on', async () => {
    const { create } = setup({
      writeTextFile: vi.fn(async () => ({ ok: false as const, error: 'unwritable' as const }))
    })
    expect(await create({ sender: 'a' }).save('<opml/>', 'x')).toEqual({
      ok: false,
      error: 'unwritable'
    })
  })
})

describe('opml showSaved', () => {
  it('reveals the path saved by an earlier call, whoever asks', async () => {
    const { deps, create } = setup()
    await create({ sender: 'a' }).save('<opml/>', 'x')
    create({ sender: 'b' }).showSaved()
    expect(deps.showItemInFolder).toHaveBeenCalledWith('/tmp/out.opml')
    create({ sender: 'none' }).showSaved()
    expect(deps.showItemInFolder).toHaveBeenCalledTimes(2)
  })

  it('does nothing before anything was saved', () => {
    const { deps, create } = setup()
    create({ sender: 'a' }).showSaved()
    expect(deps.showItemInFolder).not.toHaveBeenCalled()
  })

  it('does not remember a canceled or failed save', async () => {
    const { deps, create } = setup({
      writeTextFile: vi.fn(async () => ({ ok: false as const, error: 'unwritable' as const }))
    })
    await create({ sender: 'a' }).save('<opml/>', 'x')
    create({ sender: 'a' }).showSaved()
    expect(deps.showItemInFolder).not.toHaveBeenCalled()
  })

  it('keeps the latest saved path', async () => {
    const paths = ['/tmp/one.opml', '/tmp/two.opml']
    const { deps, create } = setup({
      showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: paths.shift() }))
    })
    await create({ sender: 'a' }).save('1', 'x')
    await create({ sender: 'a' }).save('2', 'x')
    create({ sender: 'a' }).showSaved()
    expect(deps.showItemInFolder).toHaveBeenCalledWith('/tmp/two.opml')
  })
})
