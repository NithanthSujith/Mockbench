// Copy-to-clipboard that works on a plain-HTTP LAN address. navigator.clipboard exists only in a
// secure context (https or localhost), so on http://192.168.x.x we fall back to selecting the text
// and running the legacy `execCommand('copy')` (ADR 0025). If even that is refused, the text stays
// selected and the caller asks the user to press Ctrl/Cmd+C (CLAUDE.md "A LAN IP over HTTP is not a
// secure context").

export type CopyOutcome = 'copied' | 'selected'

/** `document.execCommand('copy')` on the current selection; false when missing or refused. */
function execCopy(): boolean {
  if (typeof document.execCommand !== 'function') return false
  try {
    return document.execCommand('copy')
  } catch {
    return false
  }
}

/** Copies `text` through an off-screen textarea; used when the caller has no visible source. */
function copyThroughTextarea(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '-1000px'
  area.style.opacity = '0'
  document.body.appendChild(area)
  try {
    area.focus()
    area.select()
    return execCopy()
  } finally {
    area.remove()
  }
}

/**
 * Copies `text`. `source`, when given, should be the element that displays exactly `text`: on an
 * insecure origin it is selected (so the legacy copy, or the user's Ctrl/Cmd+C, takes its text).
 */
export async function copyText(text: string, source?: HTMLElement | null): Promise<CopyOutcome> {
  if (window.isSecureContext && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return 'copied'
    } catch {
      // Permission denied or document not focused: fall through to the legacy fallback.
    }
  }
  if (!source) return copyThroughTextarea(text) ? 'copied' : 'selected'

  const range = document.createRange()
  range.selectNodeContents(source)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  if (!execCopy()) return 'selected'
  selection?.removeAllRanges()
  return 'copied'
}
