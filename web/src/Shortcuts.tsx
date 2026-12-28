import type { RefObject } from 'react'
import { focusOn, usingKeyboard } from './focus'
import styles from './shortcuts.css?inline'

const SHORTCUTS: [does: string, keyboard: string[], gamepad: string[]][] = [
  ['Move', ['←', '→', '↑', '↓'], ['D-pad', 'Left stick']],
  ['First or last in a row', ['Home', 'End'], []],
  ['Switch game in Library', ['1–4'], ['LB', 'RB']],
  ['Switch game page or save', ['PgUp', 'PgDn'], ['LB', 'RB']],
  ['Switch full-screen picture', ['←', '→'], ['LB', 'RB']],
  ['Jump to picture', ['1–9', 'Home', 'End'], []],
  ['Compare save copies', ['C'], []],
  ['Play the game in focus', ['P'], ['X']],
  ['Open or choose', ['Enter'], ['A']],
  ['Go back or close', ['Esc'], ['B']],
  ['Show shortcuts', ['?'], ['Menu']],
]

const Caps = ({ keys }: { keys: string[] }) => (
  <td>{keys.length ? keys.map((key) => <kbd key={key}>{key}</kbd>) : <span>None</span>}</td>
)

/** What the keyboard and a controller do on the storefront. The browser keeps focus inside, and gives it back on close. */
export function Shortcuts({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  return (
    <dialog
      ref={dialog}
      className="confirm shortcuts"
      aria-labelledby="shortcuts-title"
      onClose={({ currentTarget }) => {
        // The opener can disappear during an account switch.
        if (!currentTarget.open && usingKeyboard && currentTarget.contains(document.activeElement)) focusOn(document.querySelector('[data-first]'))
      }}
      onKeyDown={({ key, isTrusted, currentTarget }) => {
        // A controller's keys don't get the browser's default scrolling.
        if (!isTrusted && /^(Arrow|Page)(Up|Down)$/.test(key)) {
          currentTarget.scrollBy(0, (key.endsWith('Up') ? -1 : 1) * currentTarget.clientHeight)
        }
      }}
    >
      <style>{styles}</style>
      <h2 id="shortcuts-title">Shortcuts</h2>
      <table className="bindings">
        <thead>
          <tr>
            <th scope="col">Action</th>
            <th scope="col">Keyboard</th>
            <th scope="col">Gamepad</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUTS.map(([does, keyboard, gamepad]) => (
            <tr key={does}>
              <th scope="row">{does}</th>
              <Caps keys={keyboard} />
              <Caps keys={gamepad} />
            </tr>
          ))}
        </tbody>
      </table>
      <div className="keys">
        <button className="key" type="button" onClick={() => dialog.current!.close()}>
          Close
        </button>
      </div>
    </dialog>
  )
}
