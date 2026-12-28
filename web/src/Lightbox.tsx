import { type ReactNode, useEffectEvent, useLayoutEffect, useRef } from 'react'
import type { Game } from './catalog'
import { ActionIcon } from './export'
import { focusOn, usingKeyboard } from './focus'
import styles from './lightbox.css?inline'
import { useStrip } from './useStrip'

/** A controller's shoulder buttons arrive as Page Up and Page Down. */
const STEPS: Record<string, number> = { ArrowLeft: -1, PageUp: -1, ArrowRight: 1, PageDown: 1 }

/** The frame a key leads to, or undefined when the key is for something else. Steps go round at both ends. */
export function frameAfter(key: string, at: number, count: number): number | undefined {
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (/^[1-9]$/.test(key) && Number(key) <= count) return Number(key) - 1
  const by = STEPS[key]
  return by && (at + by + count) % count
}

/** Native scrolling handles swipes. The reel underneath follows each change of frame. */
export function Lightbox({
  game,
  shots,
  children,
  at,
  onStep,
  onClose,
}: {
  game: Game
  shots: string[]
  children: ReactNode
  at: number
  onStep: (index: number) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const strip = useRef<HTMLUListElement>(null)
  const next = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    dialog.current!.showModal()
    // Safari would otherwise ring it after a tap.
    next.current!.focus({ focusVisible: usingKeyboard })
  }, [])

  const { frame, jump, onScroll } = useStrip(strip, at, onStep)
  const press = (key: string) => {
    const to = frameAfter(key, frame(), shots.length)
    if (to !== undefined) jump(to)
    return to
  }

  // A click on a picture can leave the focus on nothing. Listen before the page's own arrow keys.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!dialog.current!.open || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    const to = press(event.key)
    if (to === undefined) return
    event.preventDefault()
    // On a number, the ring goes with the picture. Any other button keeps it.
    focusOn(document.activeElement?.closest('.pips')?.querySelectorAll('button')[to])
  })
  useLayoutEffect(() => {
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [])

  const close = () => dialog.current!.close()

  return (
    <dialog
      ref={dialog}
      className="lightbox"
      aria-label={`${game.name} screenshots`}
      // Read the final offset before the dialog hides the strip, even if a scroll event is still queued.
      onBeforeToggle={onScroll}
      onClose={onClose}
      onClick={({ target }) => {
        // The dialog fills the screen, so the space around a picture is what there is of a backdrop.
        if (target instanceof HTMLLIElement) close()
      }}
    >
      <style>{styles}</style>
      <ul ref={strip} tabIndex={-1} onScroll={onScroll}>
        {children}
      </ul>
      <div className="bar">
        <p aria-live="polite">{shots[at]}</p>
        <button className="key" type="button" aria-label="Previous screenshot" onClick={() => press('ArrowLeft')}>
          <ActionIcon name="previous" />
        </button>
        <div className="pips" role="group" aria-label="Choose a screenshot">
          {shots.map((caption, index) => (
            <button key={caption} type="button" aria-label={`${index + 1}. ${caption}`} aria-current={index === at} onClick={() => jump(index)}>
              {index + 1}
            </button>
          ))}
        </div>
        <button className="key" type="button" aria-label="Next screenshot" ref={next} onClick={() => press('ArrowRight')}>
          <ActionIcon name="next" />
        </button>
        <button className="key" type="button" onClick={close}>
          Close
        </button>
      </div>
    </dialog>
  )
}
