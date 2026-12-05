import { Copy } from 'lucide-react'
import { useRef } from 'react'
import { IconButton, cn, useToast } from '../../../components/ui'
import { copyText } from '../../../lib/copy'

/** A mono block of text with a copy button. Works on a plain-HTTP LAN address (lib/copy). */
export function CopyBlock({
  text,
  label,
  className,
}: {
  text: string
  /** Accessible name of the block; the button is "Copy <label>". */
  label: string
  className?: string
}) {
  const { toast } = useToast()
  const ref = useRef<HTMLPreElement>(null)

  async function copy() {
    const outcome = await copyText(text, ref.current)
    toast(outcome === 'copied' ? 'Copied' : 'Selected — press Ctrl/Cmd+C')
  }

  return (
    <div className={cn('relative', className)}>
      <pre
        ref={ref}
        aria-label={label}
        className="mono m-0 whitespace-pre-wrap break-all rounded-md border border-line bg-panel-2 py-2.5 pl-3 pr-10 text-small text-ink select-text"
      >
        {text}
      </pre>
      <IconButton
        aria-label={`Copy ${label}`}
        className="absolute right-1.5 top-1.5 size-6"
        onClick={() => void copy()}
      >
        <Copy aria-hidden className="size-3.5" />
      </IconButton>
    </div>
  )
}
