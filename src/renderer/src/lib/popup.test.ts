import { afterEach, describe, expect, it } from 'vitest'
import { isPopupOpen } from './popup'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('isPopupOpen', () => {
  it.each(['dialog', 'alertdialog', 'menu', 'listbox'])('is true for role="%s"', (role) => {
    document.body.innerHTML = `<div role="${role}"></div>`
    expect(isPopupOpen()).toBe(true)
  })

  it.each(['dialog', 'alertdialog', 'menu', 'listbox'])('is true for an open role="%s"', (role) => {
    document.body.innerHTML = `<div role="${role}" data-state="open"></div>`
    expect(isPopupOpen()).toBe(true)
  })

  // reka keeps a closing popup in the DOM until its exit animation ends (about 150 to 200 ms), so
  // a quick second Esc must not count it as open.
  it.each(['dialog', 'alertdialog', 'menu', 'listbox'])(
    'is false for a closing role="%s"',
    (role) => {
      document.body.innerHTML = `<div role="${role}" data-state="closed"></div>`
      expect(isPopupOpen()).toBe(false)
    }
  )

  it('is true when one popup is closing and another is open', () => {
    document.body.innerHTML =
      '<div role="menu" data-state="closed"></div><div role="dialog" data-state="open"></div>'
    expect(isPopupOpen()).toBe(true)
  })

  it('is false for an empty document', () => {
    expect(isPopupOpen()).toBe(false)
  })

  it('is false for other roles', () => {
    document.body.innerHTML = '<div role="toolbar"></div>'
    expect(isPopupOpen()).toBe(false)
  })

  it('reads the document it is given', () => {
    const other = document.implementation.createHTMLDocument('x')
    other.body.innerHTML = '<div role="menu"></div>'
    expect(isPopupOpen(other)).toBe(true)
    expect(isPopupOpen()).toBe(false)
  })
})
