// Reading an uploaded file and saving a JSON download, both without APIs that need a secure context:
// on http://192.168.x.x blob URLs and the clipboard may be unavailable, but FileReader and a data
// URL on a temporary <a download> work everywhere (CLAUDE.md "A LAN IP over HTTP is not a secure context").

/** The text of a file the user picked. */
export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.readAsText(file)
  })
}

/** Saves `text` as a JSON file named `name`. */
export function downloadJson(name: string, text: string): void {
  const a = document.createElement('a')
  a.href = `data:application/json;charset=utf-8,${encodeURIComponent(text)}`
  a.download = name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}
