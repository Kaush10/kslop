/**
 * Console navigation entry shim. Keeps focus-visible tracking and Escape handling synchronous while loading spatial
 * lookup on idle or first navigation key.
 */
export type Direction = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'

/** Focus that a key or a controller moved always shows its ring. */
export const focusOn = (node: HTMLElement | null | undefined, options?: FocusOptions) => node?.focus({ ...options, focusVisible: true })

/** Whether the last thing used was the keyboard, to decide where focus goes on a new screen. */
export let usingKeyboard = false

/** Access can be blocked by Permissions Policy, including while a controller is in use. */
export function gamepads() {
  try {
    return navigator.getGamepads?.() ?? []
  } catch {
    return []
  }
}

let handle: ((key: string) => boolean) | undefined
let loading: Promise<void> | undefined
const queue: string[] = []

/** Input waiting for navigation belongs to the control and game that received it. */
export const discardKeys = () => {
  queue.length = 0
}

export const preloadNav = () =>
  loading ??= import('./nav')
    .then((nav) => {
      handle = nav.handleNavKey
      for (const key of queue.splice(0)) handle(key)
    })
    .catch(() => {
      loading = undefined
      discardKeys()
    })

// Some IMEs set keyCode 229 even before the composition flag is set.
const composing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229
export const shortcut = (event: KeyboardEvent) =>
  !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && !composing(event)

export function listenForKeys(onBack: () => void, onHelp: () => void): () => void {
  // Ahead of whatever answers the key, which may move the focus.
  const onAnyKey = (event: KeyboardEvent) => {
    if (!composing(event) && !/^(Shift|Control|Alt|Meta|AltGraph)$/.test(event.key)) usingKeyboard = true
  }
  const onKey = (event: KeyboardEvent) => {
    if (!shortcut(event)) return
    const { key, target } = event
    if (!(target instanceof Element) || target.matches('input, textarea, select') || (target instanceof HTMLElement && target.isContentEditable)) return
    // Page Up and Page Down turn to the game before or after on a game's own page, and still scroll everywhere else. A
    // controller's shoulder buttons, which arrive as the same keys, turn the Library too.
    const turn = key.startsWith('Page') && (!event.isTrusted || document.querySelector(':root:not(:has(dialog[open])) .game'))
    // Held down, these act once. A repeat would go on to close or leave the next thing.
    if (event.repeat && (turn || /^(escape|[?p])$/i.test(key) || (key === 'Enter' && target.matches('.game .play')))) return event.preventDefault()
    if (key === 'Escape' && !document.querySelector('dialog[open]')) onBack()
    if (key === '?') onHelp()
    const arrow = key.startsWith('Arrow')
    const act = turn || /^[1-4p]$/i.test(key)
    if (!arrow && !act && key !== 'Home' && key !== 'End') return
    if (handle) {
      if (handle(key)) event.preventDefault()
    } else if (arrow || act || document.activeElement?.closest('[data-group]')) {
      event.preventDefault()
      queue.push(key)
      void preloadNav()
    }
  }
  const onPointer = () => {
    discardKeys()
    usingKeyboard = false
  }
  addEventListener('focusin', discardKeys)
  addEventListener('keydown', onAnyKey, true)
  addEventListener('keydown', onKey)
  addEventListener('pointerdown', onPointer)
  return () => {
    discardKeys()
    removeEventListener('focusin', discardKeys)
    removeEventListener('keydown', onAnyKey, true)
    removeEventListener('keydown', onKey)
    removeEventListener('pointerdown', onPointer)
  }
}
