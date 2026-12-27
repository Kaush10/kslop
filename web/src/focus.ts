/**
 * Console navigation. Arrow keys move real DOM focus to the nearest control in that direction, so Enter, screen readers
 * and the focus ring all keep working as the browser made them.
 *
 * A `data-group` element is one stop. Arrows move freely inside it, and coming in from outside lands on its
 * `data-entry` control if it has one, the way a console remembers which tile you were on.
 */
export type Direction = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'

const FOCUSABLE = 'a[href], button:not(:disabled)'
const ENDS: Record<string, Direction[]> = { Home: ['ArrowLeft', 'ArrowUp'], End: ['ArrowRight', 'ArrowDown'] }
/** A control this far off the straight line counts as this many times further away. */
const DRIFT = 2.5

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

/** How far `to` is from `from` going in `direction`, or null when it is not that way at all. */
export function distance(from: Box, to: Box, direction: Direction, drifting = false): number | null {
  const gaps = {
    ArrowRight: to.left - from.right,
    ArrowLeft: from.left - to.right,
    ArrowDown: to.top - from.bottom,
    ArrowUp: from.top - to.bottom,
  }
  const along = gaps[direction]
  // Neighbours may touch or overlap by a hair.
  if (along < -4) return null
  const sideways = direction === 'ArrowLeft' || direction === 'ArrowRight'
  const drift = sideways
    ? Math.max(0, to.top - from.bottom, from.top - to.bottom)
    : Math.max(0, to.left - from.right, from.left - to.right)
  // Sideways moves stay in their row, unless told otherwise.
  if (sideways && drift > 0 && !drifting) return null
  return Math.max(0, along) + drift * DRIFT
}

function nearest(from: HTMLElement, candidates: HTMLElement[], direction: Direction, drifting?: boolean): HTMLElement | undefined {
  const box = from.getBoundingClientRect()
  let best: HTMLElement | undefined
  let least = Infinity
  for (const candidate of candidates) {
    const far = distance(box, candidate.getBoundingClientRect(), direction, drifting)
    if (far !== null && far < least) [best, least] = [candidate, far]
  }
  return best
}

/** Focus that a key or a controller moved always shows its ring. */
export const focusOn = (node: HTMLElement | null | undefined, options?: FocusOptions) => node?.focus({ ...options, focusVisible: true })

const controls = (scope: ParentNode) => [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => node.checkVisibility())

/** Home and End go to the end of the row, or of the column when nothing is beside it. */
function moveToEnd(directions: Direction[]): boolean {
  const from = document.activeElement
  const group = from?.closest('[data-group]')
  if (!(from instanceof HTMLElement) || !group) return false
  const inside = controls(group).filter((node) => node.closest('[data-group]') === group)
  for (const direction of directions) {
    let last: HTMLElement = from
    for (let next: HTMLElement | undefined = from; next; next = nearest(next, inside, direction)) last = next
    if (last === from) continue
    focusOn(last)
    break
  }
  return true
}

export function moveFocus(direction: Direction): boolean {
  const scope = document.querySelector('dialog[open]') ?? document
  const all = controls(scope)
  const from = document.activeElement
  if (!(from instanceof HTMLElement) || !all.includes(from)) {
    const first = scope.querySelector<HTMLElement>('[data-first]') ?? all[0]
    focusOn(first)
    return first !== undefined
  }
  const group = from.closest('[data-group]')
  const inside = all.filter((node) => node !== from && node.closest('[data-group]') === group)
  const outside = all.filter((node) => node.closest('[data-group]') !== group)
  let next = group ? nearest(from, inside, direction) : undefined
  if (!next) {
    next = nearest(from, group ? outside : [...inside, ...outside], direction)
    // Two groups side by side are reached from any row of either.
    const panes = from.closest('[data-panes]')
    if (!next && panes) next = nearest(from, outside.filter((node) => panes.contains(node)), direction, true)
    const entered = next?.closest('[data-group]')
    if (entered && entered !== group) next = entered.querySelector<HTMLElement>('[data-entry]') ?? next
  }
  focusOn(next)
  return next !== undefined
}

/** Whether the last thing used was the keyboard, to decide where focus goes on a new screen. */
export let usingKeyboard = false

export function listenForKeys(onBack: () => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    usingKeyboard = true
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) onBack()
    const moved = event.key.startsWith('Arrow') ? moveFocus(event.key as Direction) : ENDS[event.key] && moveToEnd(ENDS[event.key]!)
    if (moved) event.preventDefault()
  }
  const onPointer = () => {
    usingKeyboard = false
  }
  addEventListener('keydown', onKey)
  addEventListener('pointerdown', onPointer)
  return () => {
    removeEventListener('keydown', onKey)
    removeEventListener('pointerdown', onPointer)
  }
}
