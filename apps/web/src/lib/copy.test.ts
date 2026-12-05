import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './copy'

const realExec = document.execCommand

afterEach(() => {
  vi.unstubAllGlobals()
  document.execCommand = realExec
  document.body.innerHTML = ''
})

describe('copyText (clipboard needs a secure context; a LAN IP over HTTP is not one)', () => {
  it('uses the async clipboard in a secure context', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    expect(await copyText('hello')).toBe('copied')
    expect(writeText).toHaveBeenCalledWith('hello')
  })

  it('on an insecure origin it selects the source text and copies it with execCommand', async () => {
    vi.stubGlobal('isSecureContext', false)
    vi.stubGlobal('navigator', {})
    let copied = ''
    document.execCommand = vi.fn((command: string) => {
      copied = window.getSelection()?.toString() ?? ''
      return command === 'copy'
    })
    document.body.innerHTML = '<span id="src">http://192.168.1.24:8080/mock/demo</span>'
    expect(await copyText('x', document.getElementById('src'))).toBe('copied')
    expect(copied).toBe('http://192.168.1.24:8080/mock/demo')
    expect(window.getSelection()?.toString()).toBe('')
  })

  it('leaves the source selected when execCommand is refused, and never throws', async () => {
    vi.stubGlobal('isSecureContext', false)
    vi.stubGlobal('navigator', {})
    document.execCommand = vi.fn(() => {
      throw new Error('not allowed')
    })
    document.body.innerHTML = '<span id="src">http://192.168.1.24:8080/mock/demo</span>'
    expect(await copyText('x', document.getElementById('src'))).toBe('selected')
    expect(window.getSelection()?.toString()).toBe('http://192.168.1.24:8080/mock/demo')
  })

  it('with no source element it copies through a temporary textarea and removes it', async () => {
    vi.stubGlobal('isSecureContext', false)
    vi.stubGlobal('navigator', {})
    let copied = ''
    document.execCommand = vi.fn(() => {
      const el = document.activeElement
      copied = el instanceof HTMLTextAreaElement ? el.value : ''
      return true
    })
    expect(await copyText('mbk_secret')).toBe('copied')
    expect(copied).toBe('mbk_secret')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('falls back to selecting when the clipboard rejects (permission denied)', async () => {
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    })
    document.execCommand = vi.fn(() => false)
    document.body.innerHTML = '<span id="src">abc</span>'
    expect(await copyText('abc', document.getElementById('src'))).toBe('selected')
  })
})
