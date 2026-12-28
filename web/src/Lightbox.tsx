import { type CSSProperties, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { type Game, art } from './catalog'
import { usingKeyboard } from './focus'
import styles from './lightbox.css?inline'
import { useStrip } from './useStrip'

/** A controller's shoulder buttons arrive as Page Up and Page Down. */
const STEPS: Record<string, number> = { ArrowLeft: -1, PageUp: -1, ArrowRight: 1, PageDown: 1 }

/** The frame a key leads to, going round at both ends, or undefined when the key is for something else. */
export function frameAfter(key: string, at: number, count: number): number | undefined {
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  const by = STEPS[key]
  return by && (at + by + count) % count
}

const Chevron = ({ d }: { d: string }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
    <path d={d} />
  </svg>
)

/** Native scrolling handles swipes. The reel underneath follows each change of frame. */
export function Lightbox({
  game,
  shots,
  shotHeight,
  at,
  onStep,
  onClose,
}: {
  game: Game
  shots: string[]
  shotHeight: number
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

  const { frame, show, onScroll } = useStrip(strip, at, onStep)
  const press = (key: string) => {
    const to = frameAfter(key, frame(), shots.length)
    if (to === undefined) return false
    show(to)
    onStep(to)
    return true
  }

  // A click on a picture can leave the focus on nothing. Listen before the page's own arrow keys.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!dialog.current!.open || event.metaKey || event.ctrlKey || event.altKey) return
    if (press(event.key)) event.preventDefault()
  })
  useLayoutEffect(() => {
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  return (
    <dialog
      ref={dialog}
      className="lightbox"
      aria-label={`${game.name} screenshots`}
      onClose={onClose}
      onClick={({ target }) => {
        // The dialog fills the screen, so the space around a picture is what there is of a backdrop.
        if ((target as Element).matches('li')) dialog.current!.close()
      }}
    >
      <style>{styles}</style>
      <ul ref={strip} tabIndex={-1} style={{ '--wide': 1600 / shotHeight } as CSSProperties} onScroll={onScroll}>
        {shots.map((caption, index) => (
          <li key={caption}>
            <img src={art(game.id, String(index + 1))} width={1600} height={shotHeight} alt={caption} draggable={false} />
          </li>
        ))}
      </ul>
      <div className="bar">
        <p aria-live="polite">{shots[at]}</p>
        <span>
          {at + 1} / {shots.length}
        </span>
        <button className="key" type="button" aria-label="Previous screenshot" onClick={() => press('ArrowLeft')}>
          <Chevron d="m12 4.5-5.5 5.5 5.5 5.5" />
        </button>
        <button className="key" type="button" aria-label="Next screenshot" ref={next} onClick={() => press('ArrowRight')}>
          <Chevron d="m8 4.5 5.5 5.5L8 15.5" />
        </button>
        <button className="key" type="button" onClick={() => dialog.current!.close()}>
          Close
        </button>
      </div>
    </dialog>
  )
}
