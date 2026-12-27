import { useEffect, useRef } from 'react'
import styles from './shortcuts.css?inline'

const SHORTCUTS: [does: string, keyboard: string[], gamepad: string[]][] = [
  ['Move', ['←', '→', '↑', '↓'], ['D-pad', 'Left stick']],
  ['First or last in a row', ['Home', 'End'], []],
  ['Open or choose', ['Enter'], ['A']],
  ['Go back or close', ['Esc'], ['B']],
  ['Show shortcuts', ['?'], ['Menu']],
]

const Caps = ({ keys }: { keys: string[] }) => (
  <td>{keys.length ? keys.map((key) => <kbd key={key}>{key}</kbd>) : <span>None</span>}</td>
)

/** What the keyboard and a controller do on the storefront. The browser keeps focus inside, and gives it back on close. */
export function Shortcuts({ onClose }: { onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current!.showModal(), [])

  return (
    <dialog ref={dialog} className="confirm shortcuts" aria-labelledby="shortcuts-title" onClose={onClose}>
      <style>{styles}</style>
      <h2 id="shortcuts-title">Shortcuts</h2>
      <table>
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
