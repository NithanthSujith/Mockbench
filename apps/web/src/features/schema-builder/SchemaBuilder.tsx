import { DndContext, DragOverlay, pointerWithin } from '@dnd-kit/core'
import type { MockNode, MockSchema } from '@mockbench/schema-core'
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual'
import { Boxes, Plus } from 'lucide-react'
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useStore } from 'zustand'
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  Eyebrow,
} from '../../components/ui'
import {
  cyclicComponents,
  hasMinMaxConflict,
  refNodesNamed,
  rowIssues,
  subtreeNode,
} from './attr-utils'
import { useDebouncedEmit, useFocusRequest, useRowMoves } from './builder-hooks'
import { BuilderRow } from './BuilderRow'
import { VIRTUALIZE_ABOVE } from './drag'
import { ExtraControl } from './ExtraControl'
import { ManageComponentsDialog, type ComponentSource } from './ManageComponentsDialog'
import { recallCollapsed, rememberCollapsed } from './session'
import {
  createBuilderStore,
  previewTypeChange,
  visibleRows,
  type BuilderNode,
  type BuilderStore,
  type NodeId,
  type VisibleRow,
} from './store'
import { TypeSelect } from './TypeSelect'

/** Wait this long after the last edit before telling the editor, so a burst of typing is one change. */
export const EMIT_DEBOUNCE_MS = 250

/** First guess at a row's height before it is measured. */
const ROW_ESTIMATE_PX = 36

export interface SchemaBuilderProps {
  value: MockSchema
  onChange: (schema: MockSchema) => void
  readOnly?: boolean
  /**
   * Identifies this editor for remembering collapsed nodes across a switch to another case and back.
   * Without it nothing is remembered.
   */
  sessionKey?: string
  debounceMs?: number
  /** A store owned by the caller (the editor shares one between the Builder and JSON tabs). */
  store?: BuilderStore
  /** Notes to show on rows by node id (the amber marker for inferred nulls). */
  flags?: Record<NodeId, string>
  /**
   * The project's components (BLD-10): what a `ref` can point at. Undefined while they load, in which
   * case no `unknown_ref` badge is shown.
   */
  components?: Record<string, MockNode>
  /** Saves the project's whole `components` map (one `projects.update`). Rejects with the server's error. */
  onSaveComponents?: (next: Record<string, MockNode>) => Promise<void>
}

interface PendingTypeChange {
  id: NodeId
  type: string
  discarded: number
}

export function useBuilderStore(
  value: MockSchema,
  sessionKey: string | undefined,
  external?: BuilderStore,
): BuilderStore {
  const [store] = useState(() => {
    if (external) return external
    const created = createBuilderStore(value)
    if (sessionKey) {
      for (const id of recallCollapsed(sessionKey)) {
        const node = created.getState().state.nodes[id]
        if (node && created.getState().state.expanded.has(id)) created.getState().toggleExpanded(id)
      }
    }
    return created
  })
  return store
}

/**
 * The Builder tab (BLD-07): the schema as an indented tree, one row per node, wired to the BLD-06 store.
 * The store is the source of truth once mounted; `value` seeds it (the editor remounts per case).
 */
export function SchemaBuilder({
  value,
  onChange,
  readOnly = false,
  sessionKey,
  debounceMs = EMIT_DEBOUNCE_MS,
  store: externalStore,
  flags,
  components,
  onSaveComponents,
}: SchemaBuilderProps) {
  const store = useBuilderStore(value, sessionKey, externalStore)
  const state = useStore(store, (s) => s.state)
  const rows = useMemo(() => visibleRows(state), [state])
  const root = state.nodes[state.rootId]
  const [pending, setPending] = useState<PendingTypeChange | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [managing, setManaging] = useState(false)
  const [componentSource, setComponentSource] = useState<ComponentSource | null>(null)

  const envelopeComponents = state.envelope.components
  const known = useMemo(
    () =>
      components === undefined
        ? undefined
        : new Set([...Object.keys(envelopeComponents), ...Object.keys(components)]),
    [components, envelopeComponents],
  )
  const componentNames = useMemo(() => [...(known ?? [])], [known])
  const cyclic = useMemo(
    () => cyclicComponents({ ...envelopeComponents, ...components }),
    [components, envelopeComponents],
  )
  const conflict = useMemo(() => hasMinMaxConflict(state), [state])
  useDebouncedEmit(store, { readOnly, debounceMs, conflict, onChange })

  const virtualized = rows.length > VIRTUALIZE_ABOVE
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: virtualized ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    overscan: 8,
    getItemKey: (index) => rows[index]?.id ?? index,
  })
  const focusRow = useFocusRequest(containerRef, rows, virtualized ? virtualizer : null)
  const moves = useRowMoves(store, focusRow)

  const act = store.getState()

  const toggle = (id: NodeId) => {
    act.toggleExpanded(id)
    if (sessionKey) rememberCollapsed(sessionKey, store.getState().state)
  }

  const requestType = (id: NodeId, type: string) => {
    const preview = previewTypeChange(store.getState().state, id, type)
    if (!preview.changed) return
    if (preview.discardedNodes > 0) {
      setPending({ id, type, discarded: preview.discardedNodes })
      return
    }
    applyType(id, type)
  }

  const applyType = (id: NodeId, type: string) => {
    act.setType(id, type)
    // A new ref starts on the first component, so it never begins as an unresolved ref.
    if (type === 'ref' && componentNames[0] !== undefined)
      act.setAttr(id, 'name', componentNames[0])
  }

  const add = (parentId: NodeId) => {
    const id = act.addField(parentId)
    if (id !== null) focusRow(id)
  }

  const saveAsComponent = (id: NodeId) => {
    const node = store.getState().state.nodes[id]
    setComponentSource({
      node: subtreeNode(store.getState().state, id),
      suggestedName: componentNameFor(node?.key),
    })
    setManaging(true)
  }

  const renamed = (from: string, to: string): number => {
    const ids = refNodesNamed(store.getState().state, from)
    for (const id of ids) act.setAttr(id, 'name', to)
    return ids.length
  }

  const renderRow = (row: VisibleRow) => {
    const node = state.nodes[row.id]
    if (!node) return null
    return (
      <BuilderRow
        key={row.id}
        row={row}
        node={node}
        flag={flags?.[row.id]}
        readOnly={readOnly}
        onToggle={toggle}
        onKey={act.setKey}
        onType={requestType}
        onValues={(id, v) => act.setAttr(id, 'values', v)}
        onCount={(id, c) => act.setAttr(id, 'count', c)}
        onAdd={add}
        onRemove={act.removeNode}
        onAttr={act.setAttr}
        componentNames={componentNames}
        issues={rowIssues(node, known, cyclic)}
        onSaveAsComponent={
          components !== undefined && onSaveComponents ? saveAsComponent : undefined
        }
        dragEnabled={!readOnly}
        drop={moves.hover?.id === row.id ? moves.hover : undefined}
        onMoveKey={moves.moveByKey}
      />
    )
  }

  if (!root) return null
  const emptyObject = root.type === 'object' && root.childIds.length === 0

  return (
    <div ref={containerRef} data-screen="schema-builder/SchemaBuilder" className="py-1.5">
      <RootBar
        root={root}
        readOnly={readOnly}
        emptyObject={emptyObject}
        conflict={conflict}
        componentNames={componentNames}
        onType={(t) => requestType(root.id, t)}
        onAttr={(name, v) => act.setAttr(root.id, name, v)}
        onAddField={() => add(root.id)}
        onManageComponents={
          components === undefined
            ? undefined
            : () => {
                setComponentSource(null)
                setManaging(true)
              }
        }
      />

      {emptyObject ? (
        <div className="flex flex-col items-start gap-2 px-3.75 py-3">
          <p className="m-0 text-control text-ink-2">This case returns an empty body.</p>
          <Button size="sm" disabled={readOnly} onClick={() => add(root.id)}>
            <Plus aria-hidden className="size-3.5" />
            Add field
          </Button>
        </div>
      ) : (
        <DndContext sensors={moves.sensors} collisionDetection={pointerWithin} {...moves.handlers}>
          {virtualized ? (
            <VirtualRows
              scrollRef={scrollRef}
              virtualizer={virtualizer}
              rows={rows}
              renderRow={renderRow}
            />
          ) : (
            rows.map(renderRow)
          )}
          <DragOverlay dropAnimation={null}>
            {moves.dragId ? (
              <div className="mono pointer-events-none inline-block rounded-sm border border-line-strong bg-panel-3 px-2 py-1 text-small text-ink">
                {moves.labelOf(moves.dragId)}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}
      <div aria-live="polite" data-testid="move-announcer" className="sr-only">
        {moves.announcement}
      </div>

      {components !== undefined ? (
        <ManageComponentsDialog
          open={managing}
          onOpenChange={setManaging}
          components={components}
          readOnly={readOnly || !onSaveComponents}
          onSave={onSaveComponents ?? (() => Promise.resolve())}
          onRenamed={renamed}
          source={componentSource}
        />
      ) : null}

      <DiscardChildrenDialog
        pending={pending}
        onCancel={() => setPending(null)}
        onConfirm={(p) => {
          applyType(p.id, p.type)
          setPending(null)
        }}
      />
    </div>
  )
}

/** A component name suggested from a field key: identifier characters only, starting upper-case. */
function componentNameFor(key: string | null | undefined): string {
  const suggested = (key ?? 'Component').replace(/[^A-Za-z0-9_]/g, '_')
  const base = /^[A-Za-z]/.test(suggested) ? suggested : `C_${suggested}`
  return base.charAt(0).toUpperCase() + base.slice(1)
}

/** The bar above the tree: the root's type and control, the min/max notice, and the root actions. */
function RootBar({
  root,
  readOnly,
  emptyObject,
  conflict,
  componentNames,
  onType,
  onAttr,
  onAddField,
  onManageComponents,
}: {
  root: BuilderNode
  readOnly: boolean
  emptyObject: boolean
  conflict: boolean
  componentNames: readonly string[]
  onType: (type: string) => void
  onAttr: (name: string, value: unknown) => void
  onAddField: () => void
  /** Undefined when the caller has no components to manage. */
  onManageComponents: (() => void) | undefined
}) {
  const canAddHere = root.type === 'object' && !emptyObject
  return (
    <div className="flex flex-wrap items-center gap-2 px-3.75 py-1.5">
      <Eyebrow>Root</Eyebrow>
      <div className="w-30">
        <TypeSelect value={root.type} label="Root type" disabled={readOnly} onChange={onType} />
      </div>
      <ExtraControl
        node={root}
        disabled={readOnly}
        onValues={(v) => onAttr('values', v)}
        onCount={(c) => onAttr('count', c)}
        componentNames={componentNames}
        onRefName={(n) => onAttr('name', n)}
      />
      {conflict ? (
        <span role="status" className="text-small text-bad">
          Saving is paused until min is not greater than max.
        </span>
      ) : null}
      {onManageComponents ? (
        <Button
          variant="ghost"
          size="sm"
          className={canAddHere ? undefined : 'ml-auto'}
          onClick={onManageComponents}
        >
          <Boxes aria-hidden className="size-3.5" />
          Manage components
        </Button>
      ) : null}
      {canAddHere ? (
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          aria-label="Add field to root"
          disabled={readOnly}
          onClick={onAddField}
        >
          <Plus aria-hidden className="size-3.5" />
          Add field
        </Button>
      ) : null}
    </div>
  )
}

/** Large trees (more than VIRTUALIZE_ABOVE rows): only the rows in view are mounted. */
function VirtualRows({
  scrollRef,
  virtualizer,
  rows,
  renderRow,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  virtualizer: Virtualizer<HTMLDivElement, Element>
  rows: readonly VisibleRow[]
  renderRow: (row: VisibleRow) => ReactNode
}) {
  return (
    <div ref={scrollRef} data-testid="builder-scroll" className="h-[70vh] min-h-60 overflow-auto">
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]
          if (!row) return null
          return (
            <div
              key={item.key}
              ref={virtualizer.measureElement}
              data-index={item.index}
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateY(${item.start}px)` }}
            >
              {renderRow(row)}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Confirms a type change that would drop nested fields. */
function DiscardChildrenDialog({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: PendingTypeChange | null
  onCancel: () => void
  onConfirm: (pending: PendingTypeChange) => void
}) {
  return (
    <Dialog open={pending !== null} onOpenChange={(open) => !open && onCancel()}>
      {pending ? (
        <DialogContent
          title={`Switching to ${pending.type} discards ${pending.discarded} child ${
            pending.discarded === 1 ? 'field' : 'fields'
          }`}
          description="The nested fields are removed from this case's schema."
        >
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button className="bg-bad" onClick={() => onConfirm(pending)}>
              Discard
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
