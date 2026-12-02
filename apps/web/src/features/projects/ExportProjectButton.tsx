import { useState } from 'react'
import { Button } from '../../components/ui'
import { api } from '../../lib/api/client'
import { isApiError } from '../../lib/api/errors'
import { downloadJson } from '../../lib/json-file'
import { exportFileName, exportText } from './project-file'

/** Downloads the project's draft and presets as `<slug>.mockbench.json`. */
export function ExportProjectButton({ projectId, slug }: { projectId: string; slug: string }) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function run() {
    setBusy(true)
    setFailure(null)
    try {
      const doc = await api.projects.export({ params: { projectId } })
      downloadJson(exportFileName(slug), exportText(doc))
    } catch (error) {
      setFailure(isApiError(error) ? error.message : 'Could not export the project.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {failure ? (
        <span role="alert" className="text-small text-bad">
          {failure}
        </span>
      ) : null}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run()}>
        Export
      </Button>
    </>
  )
}
