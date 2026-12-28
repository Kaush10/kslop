/** Plays a controller through the keys the page already answers to. Fetched when the first controller connects. */

/** The standard mapping's button numbers. */
const BUTTONS: [button: number, key: string][] = [
  [0, 'Enter'],
  [1, 'Escape'],
  [4, 'PageUp'],
  [5, 'PageDown'],
  [9, '?'],
  [12, 'ArrowUp'],
  [13, 'ArrowDown'],
  [14, 'ArrowLeft'],
  [15, 'ArrowRight'],
]
/** How far the stick has to lean. */
const LEAN = 0.5
/** A direction held down moves again after the first wait, then at the pace of the second. */
const WAIT = 400
const REPEAT = 130

function pressed({ buttons, axes: [x = 0, y = 0] }: Gamepad): string[] {
  const keys = BUTTONS.filter(([button]) => buttons[button]?.pressed).map(([, key]) => key)
  if (Math.max(Math.abs(x), Math.abs(y)) < LEAN) return keys
  return [...keys, Math.abs(x) > Math.abs(y) ? (x < 0 ? 'ArrowLeft' : 'ArrowRight') : y < 0 ? 'ArrowUp' : 'ArrowDown']
}

function press(key: string) {
  let target = document.activeElement ?? document.body
  while (target.shadowRoot?.activeElement) target = target.shadowRoot.activeElement
  const handled = !target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true }))
  if (handled) return
  // A browser does these two itself, but only for a real key.
  if (key === 'Enter' && target instanceof HTMLElement && target !== document.body) target.click()
  const dialog = key === 'Escape' && document.querySelector<HTMLDialogElement>('dialog[open]')
  if (dialog && dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
}

/** When each key that is down may act again. */
const held = new Map<string, number>()
let frame = 0

function poll(now: number) {
  const pads = navigator.getGamepads().filter((pad) => pad?.connected && pad.mapping === 'standard') as Gamepad[]
  if (!pads.length) {
    frame = 0
    return
  }
  frame = requestAnimationFrame(poll)
  const down = new Set(pads.flatMap(pressed))
  for (const key of held.keys()) if (!down.has(key)) held.delete(key)
  for (const key of down) {
    const next = held.get(key)
    if (next !== undefined && now < next) continue
    held.set(key, !key.startsWith('Arrow') ? Infinity : now + (next === undefined ? WAIT : REPEAT))
    if (document.hasFocus()) press(key)
  }
}

export function start() {
  if (frame) return
  // The press that wakes a controller is not a choice.
  held.clear()
  for (const pad of navigator.getGamepads()) if (pad) for (const key of pressed(pad)) held.set(key, Infinity)
  frame = requestAnimationFrame(poll)
}
