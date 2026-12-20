// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { APP_ORIGIN } from './appUrl'
import { allowPermission, denyAll, EMBED_ORIGINS, type PermissionPolicy } from './permissions'

const packaged: PermissionPolicy = { appOrigin: APP_ORIGIN, embedOrigins: EMBED_ORIGINS }
const dev: PermissionPolicy = { appOrigin: 'http://localhost:5173', embedOrigins: EMBED_ORIGINS }

const refused = [
  'media',
  'mediaKeySystem',
  'geolocation',
  'notifications',
  'openExternal',
  'clipboard-read',
  'midi',
  'midiSysex',
  'pointerLock',
  'display-capture',
  'hid',
  'serial',
  'usb',
  'bluetooth',
  'idle-detection',
  'window-management',
  'fileSystem',
  'unknown',
  ''
]

describe('allowPermission', () => {
  it('lets the app copy to the clipboard and go fullscreen', () => {
    expect(allowPermission(packaged, 'clipboard-sanitized-write', 'app://raven/index.html')).toBe(
      true
    )
    expect(allowPermission(packaged, 'fullscreen', 'app://raven/index.html')).toBe(true)
  })

  it('lets the video players go fullscreen only', () => {
    for (const origin of EMBED_ORIGINS) {
      expect(allowPermission(packaged, 'fullscreen', origin)).toBe(true)
      expect(allowPermission(packaged, 'clipboard-sanitized-write', origin)).toBe(false)
      expect(allowPermission(packaged, 'clipboard-read', origin)).toBe(false)
      expect(allowPermission(packaged, 'media', origin)).toBe(false)
    }
  })

  it.each(refused)('refuses %j to the app', (permission) => {
    expect(allowPermission(packaged, permission, APP_ORIGIN)).toBe(false)
    expect(allowPermission(dev, permission, 'http://localhost:5173')).toBe(false)
  })

  it('refuses every permission to other, missing or unparseable origins', () => {
    const asked = [
      'https://example.com',
      'https://www.youtube-nocookie.com.evil.example',
      'http://www.youtube-nocookie.com',
      'app://raven.evil',
      'app://evil',
      'file:///index.html',
      'about:blank',
      'data:text/html,hi',
      'not a url',
      '',
      null,
      undefined
    ]
    for (const requesting of asked) {
      expect(allowPermission(packaged, 'fullscreen', requesting)).toBe(false)
      expect(allowPermission(packaged, 'clipboard-sanitized-write', requesting)).toBe(false)
    }
  })

  it('follows the dev server origin in development', () => {
    expect(allowPermission(dev, 'clipboard-sanitized-write', 'http://localhost:5173/')).toBe(true)
    expect(allowPermission(dev, 'fullscreen', 'http://localhost:5173')).toBe(true)
    expect(allowPermission(dev, 'fullscreen', 'http://localhost:5174')).toBe(false)
    expect(allowPermission(dev, 'fullscreen', APP_ORIGIN)).toBe(false)
  })

  it('judges a full URL by its origin', () => {
    expect(allowPermission(packaged, 'fullscreen', 'https://player.vimeo.com/video/1?h=2')).toBe(
      true
    )
    expect(allowPermission(packaged, 'fullscreen', 'HTTPS://Player.Vimeo.com/video/1')).toBe(true)
    expect(allowPermission(packaged, 'clipboard-sanitized-write', 'app://raven/a/b?c#d')).toBe(true)
  })
})

describe('denyAll', () => {
  it('never grants', () => {
    expect(denyAll()).toBe(false)
  })
})
