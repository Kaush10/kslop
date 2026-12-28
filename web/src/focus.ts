/**
 * Console navigation entry shim. Keeps focus-visible tracking and Escape handling synchronous while loading spatial
 * lookup on idle or first navigation key.
 */
export type Direction = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'

/** Focus that a key or a controller moved always shows its ring. */
export const focusOn = (node: HTMLElement | null | undefined, options?: FocusOptions) => node?.focus({ ...options, focusVisible: true })

/** Whether the last thing used was the keyboard, to decide where focus goes on a new screen. */
export let usingKeyboard = false

let handle: ((key: string) => boolean) | undefined
let loading: Promise<void> | undefined
const queue: string[] = []

export const preloadNav = () =>
  handle
    ? undefined
    : (loading ??= import('./nav')
        .then(({ handleNavKey }) => {
          handle = handleNavKey
          for (const key of queue.splice(0)) handleNavKey(key)
        })
        .catch(() => {
          loading = undefined
          queue.length = 0
        }))

export function listenForKeys(onBack: () => void, onHelp: () => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    usingKeyboard = true
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    const { key, target } = event
    if (!(target instanceof Element) || target.matches('input, textarea, select') || (target instanceof HTMLElement && target.isContentEditable)) return
    if (key === 'Escape' && !document.querySelector('dialog[open]')) onBack()
    if (key === '?' && !event.repeat) onHelp()
    const arrow = key.startsWith('Arrow')
    // Page Up and Page Down still scroll. Only a controller's shoulder buttons, which arrive as the same keys, turn to a game.
    const turn = /^[1-4]$/.test(key) || (key.startsWith('Page') && !event.isTrusted)
    if (!arrow && !turn && key !== 'Home' && key !== 'End') return
    if (handle) {
      if (handle(key)) event.preventDefault()
    } else if (arrow || turn || document.activeElement?.closest('[data-group]')) {
      event.preventDefault()
      queue.push(key)
      void preloadNav()
    }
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
