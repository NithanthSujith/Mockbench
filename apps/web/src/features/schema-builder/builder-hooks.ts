// The SchemaBuilder's behaviour that is not rendering: emitting the schema, moving focus to a row,
// and moving rows by drag (BLD-08) or Alt+Arrow keys. Split out of SchemaBuilder.tsx; no new behaviour.
import {
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import type { MockSchema } from '@mockbench/schema-core'
import type { Virtualizer } from '@tanstack/react-virtual'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { planDrop, planKeyMove, zoneAt, type DropZone, type KeyMove } from './drag'
import type { BuilderStore, NodeId, VisibleRow } from './store'

/**
 * Emits the schema, debounced, whenever the document (not just the expanded set) changes. While
 * `conflict` is true (min greater than max) the save is held until the row is fixed; the badge says why.
 * Anything pending is flushed on unmount.
 */
export function useDebouncedEmit(
  store: BuilderStore,
  {
    readOnly,
    debounceMs,
    conflict,
    onChange,
  }: {
    readOnly: boolean
    debounceMs: number
    conflict: boolean
    onChange: (schema: MockSchema) => void
  },
): void {
  const conflictRef = useRef(conflict)
  conflictRef.current = conflict
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  useEffect(() => {
    if (readOnly) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let dirty = false
    const emit = () => {
      timer = undefined
      if (!dirty) return
      if (conflictRef.current) return
      dirty = false
      onChangeRef.current(store.getState().toSchema())
    }
    const unsubscribe = store.subscribe((next, prev) => {
      if (next.state.nodes === prev.state.nodes && next.state.envelope === prev.state.envelope) {
        return
      }
      dirty = true
      clearTimeout(timer)
      timer = setTimeout(emit, debounceMs)
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
      emit()
    }
  }, [store, readOnly, debounceMs])
}

/**
 * Returns `focusRow(id)`: after the next render, focus that row's key input. A virtualised row that is
 * out of the window is not in the DOM, so it is scrolled to first.
 */
export function useFocusRequest(
  containerRef: RefObject<HTMLElement | null>,
  rows: readonly VisibleRow[],
  virtualizer: Virtualizer<HTMLDivElement, Element> | null,
): (id: NodeId) => void {
  const [focusId, setFocusId] = useState<NodeId | null>(null)
  useEffect(() => {
    if (focusId === null) return
    const find = () =>
      containerRef.current?.querySelector<HTMLInputElement>(`[data-node-input="${focusId}"]`)
    const input = find()
    if (input) {
      input.focus()
      setFocusId(null)
      return
    }
    const index = rows.findIndex((r) => r.id === focusId)
    if (!virtualizer || index < 0) {
      setFocusId(null)
      return
    }
    virtualizer.scrollToIndex(index)
    const frame = requestAnimationFrame(() => {
      find()?.focus()
      setFocusId(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [containerRef, focusId, rows, virtualizer])
  return setFocusId
}

export interface DropHover {
  id: NodeId
  zone: DropZone
  ok: boolean
}

/**
 * Row moves (BLD-08). The drop indicator is computed on every pointer move and applied on release;
 * Alt+Arrow moves apply at once. Both announce the move and focus the moved row.
 */
export function useRowMoves(store: BuilderStore, focusRow: (id: NodeId) => void) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  const [dragId, setDragId] = useState<NodeId | null>(null)
  const [hover, setHover] = useState<DropHover | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const hoverRef = useRef(hover)
  hoverRef.current = hover

  const labelOf = (id: NodeId) => store.getState().state.nodes[id]?.key ?? 'item'

  const onDragStart = (event: DragStartEvent) => setDragId(String(event.active.id))

  const onDragMove = (event: DragMoveEvent) => {
    const { active, over, delta, activatorEvent } = event
    if (!over) return setHover(null)
    const y = (activatorEvent as PointerEvent).clientY + delta.y
    const overNode = store.getState().state.nodes[String(over.id)]
    const zone = zoneAt(over.rect.top, over.rect.height, y, overNode?.type === 'object')
    const plan = planDrop(store.getState().state, String(active.id), String(over.id), zone)
    const next = plan ? { id: String(over.id), zone, ok: plan.ok } : null
    const prev = hoverRef.current
    if (prev?.id === next?.id && prev?.zone === next?.zone && prev?.ok === next?.ok) return
    setHover(next)
  }

  const onDragEnd = (event: DragEndEvent) => {
    const current = hoverRef.current
    setDragId(null)
    setHover(null)
    if (!current || !current.ok) return
    const activeId = String(event.active.id)
    const plan = planDrop(store.getState().state, activeId, current.id, current.zone)
    if (!plan?.ok || !store.getState().moveNode(activeId, plan.parentId, plan.index)) return
    const where = current.zone === 'inside' ? 'into' : current.zone
    setAnnouncement(`moved ${labelOf(activeId)} ${where} ${labelOf(current.id)}`)
    focusRow(activeId)
  }

  const onDragCancel = () => {
    setDragId(null)
    setHover(null)
  }

  const moveByKey = (id: NodeId, move: KeyMove) => {
    const plan = planKeyMove(store.getState().state, id, move)
    if (!plan || !store.getState().moveNode(id, plan.parentId, plan.index)) return
    setAnnouncement(plan.message)
    focusRow(id)
  }

  return {
    sensors,
    dragId,
    hover,
    announcement,
    labelOf,
    handlers: { onDragStart, onDragMove, onDragEnd, onDragCancel },
    moveByKey,
  }
}
