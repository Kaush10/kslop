import type { Json } from 'kslop/contract'
import { isRecord } from 'kslop/progress'
import { useState } from 'react'
import styles from './diff.css?inline'
import { usingKeyboard } from './focus'

/** One value the two copies do not share. A side that does not have it at all is undefined. */
export interface Change {
  path: string[]
  cloud: Json | undefined
  device: Json | undefined
}

/** Past this the table is no longer something to read. */
const MOST_ROWS = 200
const MOST_TEXT = 120

type Frame =
  | { left: Json[]; right: Json[]; index: number }
  | { left: Record<string, Json>; right: Record<string, Json>; index: number; keys: string[]; shared: number }

/** Walk depth first, copying a path only for a difference. One extra row tells us there is more. */
export function changes(cloud: Json | undefined, device: Json | undefined): Change[] {
  const found: Change[] = []
  const stack: Frame[] = []
  const path: string[] = []

  function visit(left: Json | undefined, right: Json | undefined, key?: string | number) {
    if (left === right) return
    if (key !== undefined) path.push(String(key))
    if (Array.isArray(left) && Array.isArray(right)) {
      stack.push({ left, right, index: 0 })
    } else if (isRecord(left) && isRecord(right)) {
      stack.push({ left, right, index: 0, keys: Object.keys(left), shared: 0 })
    } else {
      found.push({ path: path.slice(), cloud: left, device: right })
      path.pop()
    }
  }

  visit(cloud, device)
  while (stack.length && found.length <= MOST_ROWS) {
    const frame = stack[stack.length - 1]!
    if ('keys' in frame) {
      const { left, right, keys } = frame
      if (frame.index < keys.length) {
        const key = keys[frame.index++]!
        const shared = Object.hasOwn(right, key)
        if (shared) frame.shared++
        visit(left[key], shared ? right[key] : undefined, key)
        continue
      }
      // Device-only fields follow the cloud's fields, in the device's own order.
      const other = Object.keys(right)
      if (other.length > frame.shared) {
        for (const key of other) {
          if (!Object.hasOwn(left, key)) found.push({ path: [...path, key], cloud: undefined, device: right[key] })
          if (found.length > MOST_ROWS) return found
        }
      }
    } else {
      const { left, right } = frame
      const len = Math.max(left.length, right.length)
      let i = frame.index
      while (i < len && left[i] === right[i]) i++
      if (i < len) {
        frame.index = i + 1
        visit(left[i], right[i], i)
        continue
      }
    }
    stack.pop()
    path.pop()
  }
  return found
}

/** Which rows can be shown on their own, and how a table of nothing else is summed up. */
const KINDS = {
  all: ['All', ''],
  changed: ['Changed', 'changed'],
  cloud: ['Cloud only', 'only in the cloud'],
  device: ['Device only', 'only on this device'],
} as const
type Kind = keyof typeof KINDS

const kindOf = ({ cloud, device }: Change): Kind => (device === undefined ? 'cloud' : cloud === undefined ? 'device' : 'changed')

const Value = ({ value }: { value: Json | undefined }) => {
  if (value === undefined) return <td data-none>Not there</td>
  const text = JSON.stringify(value)
  return <td>{text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)}…` : text}</td>
}

// A refresh can remove one button or the entire filter. Keep focus in the surrounding box.
const keepFocus = (button: HTMLButtonElement | null) => () => {
  if (button === document.activeElement) button?.closest<HTMLElement>('.diff')?.focus({ preventScroll: true, focusVisible: usingKeyboard })
}

/** The values two copies of a save disagree on, side by side. */
export function Diff({ cloud, device }: { cloud: Json; device: Json }) {
  const [shown, setShown] = useState<Kind>('all')
  const found = changes(cloud, device)
  const more = found.length > MOST_ROWS
  if (more) found.pop()
  const rows: Record<Kind, Change[]> = { all: found, changed: [], cloud: [], device: [] }
  for (const change of found) rows[kindOf(change)].push(change)
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => rows[kind].length)
  if (shown !== 'all' && !rows[shown].length) setShown('all')
  return (
    <>
      <style>{styles}</style>
      {more && <p>Showing the first {MOST_ROWS} differences.</p>}
      {kinds.length > 2 ? (
        <div className="kinds segments" role="group" aria-label="Show">
          {kinds.map((kind) => (
            <button key={kind} ref={keepFocus} type="button" aria-pressed={kind === shown} onClick={() => setShown(kind)}>
              {KINDS[kind][0]} <b>{rows[kind].length}</b>
            </button>
          ))}
        </div>
      ) : (
        <p>{found.length ? `${found.length} ${KINDS[kindOf(found[0]!)][1]}` : 'Every value is the same. Only their order or the save version differs.'}</p>
      )}
      {found.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Value</th>
              <th scope="col">Cloud</th>
              <th scope="col">This device</th>
            </tr>
          </thead>
          <tbody>
            {rows[shown].map((change) => (
              <tr key={JSON.stringify(change.path)}>
                <th scope="row">{change.path.join(' › ')}</th>
                <Value value={change.cloud} />
                <Value value={change.device} />
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more && <p>Export both copies to see all differences.</p>}
    </>
  )
}
