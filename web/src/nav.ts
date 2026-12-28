/**
 * Spatial console navigation. Loaded lazily on window load or first navigation key press so cold entry stays lean.
 */
import { type Direction, focusOn } from './focus'
import { finishTurn, navigate } from './router'

/** The bar along the bottom stays on screen, so it would always be the nearest thing below. */
const FOCUSABLE = 'a[href], button:not(:disabled, .legend *)'
const ENDS: Record<string, Direction[]> = { Home: ['ArrowLeft', 'ArrowUp'], End: ['ArrowRight', 'ArrowDown'] }
/** A control this far off the straight line counts as this many times further away. */
const DRIFT = 2.5

export interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

/** How far `to` is from `from` going in `direction`, or null when it is not that way at all. */
export function distance(from: Box, to: Box, direction: Direction, drifting = false): number | null {
  let along: number
  let sideways: boolean
  if (direction === 'ArrowRight') {
    along = to.left - from.right
    sideways = true
  } else if (direction === 'ArrowLeft') {
    along = from.left - to.right
    sideways = true
  } else if (direction === 'ArrowDown') {
    along = to.top - from.bottom
    sideways = false
  } else {
    along = from.top - to.bottom
    sideways = false
  }
  // Neighbours may touch or overlap by a hair.
  if (along < -4) return null
  const drift = sideways
    ? Math.max(0, to.top - from.bottom, from.top - to.bottom)
    : Math.max(0, to.left - from.right, from.left - to.right)
  // Sideways moves stay in their row, unless told otherwise.
  if (sideways && drift > 0 && !drifting) return null
  return (along > 0 ? along : 0) + drift * DRIFT
}

function nearestFrom(fromBox: Box, candidates: HTMLElement[], boxes: Box[], direction: Direction, drifting = false): number {
  let best = -1
  let least = Infinity
  for (let i = 0; i < candidates.length; i++) {
    const far = distance(fromBox, boxes[i]!, direction, drifting)
    if (far !== null && far < least) {
      best = i
      least = far
    }
  }
  return best
}

const controls = (scope: ParentNode) => [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => node.checkVisibility())

/** Home and End go to the end of the row, or of the column when nothing is beside it. */
export function moveToEnd(directions: Direction[]): boolean {
  const from = document.activeElement
  const group = from?.closest('[data-group]')
  if (!(from instanceof HTMLElement) || !group) return false
  // At either end of the filter, stay in the row. Up and Down still use the whole inspector.
  const row = from.closest('.kinds')
  const inside = row ? controls(row) : controls(group).filter((node) => node.closest('[data-group]') === group)
  const boxes = inside.map((node) => node.getBoundingClientRect())
  const startIdx = inside.indexOf(from)
  const startBox = startIdx >= 0 ? boxes[startIdx]! : from.getBoundingClientRect()
  for (const direction of directions) {
    let last: HTMLElement = from
    let box: Box = startBox
    for (;;) {
      const nextIdx = nearestFrom(box, inside, boxes, direction)
      if (nextIdx < 0) break
      last = inside[nextIdx]!
      box = boxes[nextIdx]!
    }
    if (last === from) continue
    focusOn(last)
    break
  }
  return true
}

/** Going up or down, a group with a way in is as wide as all of it. The Spotlight is above every card, and PLAY above only the first. */
function boxOf(node: HTMLElement, direction: Direction): Box {
  const box = node.getBoundingClientRect()
  const group = direction === 'ArrowUp' || direction === 'ArrowDown' ? node.closest('[data-group]:has([data-entry])') : null
  if (!group) return box
  const { left, right } = group.getBoundingClientRect()
  return { left, right, top: box.top, bottom: box.bottom }
}

export function moveFocus(direction: Direction): boolean {
  const scope = document.querySelector('dialog[open]') ?? document
  const all = controls(scope)
  const from = document.activeElement
  // After a refresh the comparison itself can have focus. Move from there without making it another stop on the way in.
  if (!(from instanceof HTMLElement) || (!all.includes(from) && !from.matches('.diff'))) {
    const first = scope.querySelector<HTMLElement>('[data-first]') ?? all[0]
    focusOn(first)
    return first !== undefined
  }
  const group = from.closest('[data-group]')
  const inside: HTMLElement[] = []
  const outside: HTMLElement[] = []
  for (let i = 0; i < all.length; i++) {
    const node = all[i]!
    if (node.closest('[data-group]') === group) {
      if (node !== from) inside.push(node)
    } else {
      outside.push(node)
    }
  }
  const fromBox = from.getBoundingClientRect()
  let next: HTMLElement | undefined
  if (group && inside.length) {
    let least = Infinity
    for (let i = 0; i < inside.length; i++) {
      const candidate = inside[i]!
      const far = distance(fromBox, candidate.getBoundingClientRect(), direction)
      if (far !== null && far < least) {
        next = candidate
        least = far
      }
    }
  }
  if (!next) {
    const pool = group ? outside : [...inside, ...outside]
    const poolBoxes = pool.map((node) => boxOf(node, direction))
    const idx = nearestFrom(fromBox, pool, poolBoxes, direction)
    if (idx >= 0) next = pool[idx]
    // Two groups side by side are reached from any row of either.
    const panes = !next ? from.closest('[data-panes]') : null
    if (panes) {
      let best: HTMLElement | undefined
      let least = Infinity
      for (let i = 0; i < pool.length; i++) {
        const candidate = pool[i]!
        if (!panes.contains(candidate)) continue
        const far = distance(fromBox, poolBoxes[i]!, direction, true)
        if (far !== null && far < least) {
          best = candidate
          least = far
        }
      }
      next = best
    }
    const entered = next?.closest('[data-group]')
    if (entered && entered !== group) next = entered.querySelector<HTMLElement>('[data-entry]') ?? next
  }
  focusOn(next)
  return next !== undefined
}

/**
 * Opens the save in a slot. Focus beside the slots stays there, on the same control if this save has it too. From anywhere
 * else it goes to the slot.
 */
function openSave(slot: HTMLElement) {
  const from = document.activeElement?.closest<HTMLElement>('.inspector *')
  slot.click()
  const inspector = document.querySelector('.inspector')!
  inspector.scrollIntoView({ block: 'nearest' })
  const find = (what: string) => inspector.querySelector<HTMLElement>(what)
  focusOn(from ? (find(`[data-resume="${from.dataset.resume}"]:not(:disabled, [aria-selected=false])`) ?? find('[data-entry]')) : slot)
}

/**
 * Turns to a game. In the Library, focus on PLAY or Details stays there, and from anywhere else it goes to the game's
 * card. A game's own page gives way to the next one, which starts on its PLAY.
 */
function turnTo(key: string): boolean {
  if (document.querySelector('dialog[open]')) return false
  if (key.startsWith('Page')) {
    finishTurn?.()
    const beside = document.querySelector<HTMLAnchorElement>(`.siblings [rel=${key === 'PageUp' ? 'prev' : 'next'}]`)
    if (beside) {
      navigate(beside.pathname)
      return true
    }
    const slots = [...document.querySelectorAll<HTMLElement>('.slot')]
    const slot = slots.at((slots.findIndex((node) => node.ariaExpanded === 'true') + (key === 'PageUp' ? -1 : 1)) % slots.length)
    if (slot) {
      openSave(slot)
      return true
    }
  }
  const cards = [...document.querySelectorAll<HTMLElement>('.shelf [aria-current]')]
  if (!cards.length) return false
  const by = { PageUp: cards.length - 1, PageDown: 1 }[key]
  const index = by ? (cards.findIndex((card) => card.ariaCurrent === 'true') + by) % cards.length : Number(key) - 1
  // Hover can change the spotlight while the destination card already has focus.
  if (document.activeElement === cards[index] || document.activeElement?.closest('.hero .keys')) {
    document.querySelectorAll<HTMLElement>('.ticks button')[index]!.click()
  } else focusOn(cards[index])
  return true
}

let lastPlay: { href: string; at: number } | undefined

/** Plays the game this page is about, or the one that has the focus. */
function play(): boolean {
  if (document.querySelector('dialog[open]')) return false
  const link = (document.querySelector('.game') ?? document.activeElement?.closest('.card, .hero'))?.querySelector<HTMLAnchorElement>('a.play')
  // The page still hears keys until the game opens, and works again if the player stops it from opening.
  const at = performance.now()
  if (!link || (lastPlay?.href === link.href && at - lastPlay.at < 1000)) return false
  lastPlay = { href: link.href, at }
  link.click()
  return true
}

export function handleNavKey(key: string): boolean {
  if (key.toLowerCase() === 'p') return play()
  if (key.startsWith('Arrow')) return moveFocus(key as Direction)
  return ENDS[key] ? moveToEnd(ENDS[key]) : turnTo(key)
}
