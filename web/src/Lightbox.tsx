import { type CSSProperties, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { type Game, art } from './catalog'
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
  if (/^[1-9]$/.test(key)) return Number(key) <= count ? Number(key) - 1 : undefined
  const by = STEPS[key]
  return by && (at + by + count) % count
}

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
  const go = (to: number) => {
    show(to)
    onStep(to)
  }
  const press = (key: string) => {
    const to = frameAfter(key, frame(), shots.length)
    if (to !== undefined) go(to)
    return to
  }

  // A click on a picture can leave the focus on nothing. Listen before the page's own arrow keys.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!dialog.current!.open || event.metaKey || event.ctrlKey || event.altKey) return
    const to = press(event.key)
    if (to === undefined) return
    event.preventDefault()
    // On a number, the ring goes with the picture. Any other button keeps it.
    focusOn((event.target as Element).closest('.pips')?.children[to] as HTMLElement | undefined)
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
        <button className="key" type="button" aria-label="Previous screenshot" onClick={() => press('ArrowLeft')}>
          <ActionIcon name="previous" />
        </button>
        <div className="pips" role="group" aria-label="Choose a screenshot">
          {shots.map((caption, index) => (
            <button key={caption} type="button" aria-label={`${index + 1}. ${caption}`} aria-current={index === at} onClick={() => go(index)}>
              {index + 1}
            </button>
          ))}
        </div>
        <button className="key" type="button" aria-label="Next screenshot" ref={next} onClick={() => press('ArrowRight')}>
          <ActionIcon name="next" />
        </button>
        <button className="key" type="button" onClick={() => dialog.current!.close()}>
          Close
        </button>
      </div>
    </dialog>
  )
}
