import type { Json } from 'kslop/contract'
import { useLayoutEffect, useRef, useState } from 'react'
import styles from './diff.css?inline'
import { usingKeyboard } from './focus'

/** One value the two copies do not share. A side that does not have it at all is undefined. */
export interface Change {
  path: string[]
  cloud: Json | undefined
  device: Json | undefined
}

type Branch = Record<string, Json> | Json[]
const isBranch = (value: Json | undefined): value is Branch => typeof value === 'object' && value !== null

/** Past this the table is no longer something to read. */
const MOST_ROWS = 200
const MOST_TEXT = 120

type Frame =
  | { array: true; left: Json[]; right: Json[]; index: number; len: number }
  | { array: false; left: Record<string, Json>; right: Record<string, Json>; lKeys: string[]; rKeys: string[] | null; i: number; j: number; shared: number }

/** Walk depth first, copying a path only for a difference. One extra row tells us there is more. */
export function changes(cloud: Json | undefined, device: Json | undefined): Change[] {
  const found: Change[] = []
  if (cloud === device) return found
  if (!isBranch(cloud) || !isBranch(device) || Array.isArray(cloud) !== Array.isArray(device)) {
    found.push({ path: [], cloud, device })
    return found
  }

  const stack: Frame[] = []
  const path: string[] = []
  const pushBranch = (left: Branch, right: Branch) => {
    if (Array.isArray(left)) {
      const r = right as Json[]
      stack.push({ array: true, left, right: r, index: 0, len: Math.max(left.length, r.length) })
    } else {
      const r = right as Record<string, Json>
      stack.push({ array: false, left, right: r, lKeys: Object.keys(left), rKeys: null, i: 0, j: 0, shared: 0 })
    }
  }

  pushBranch(cloud, device)
  while (stack.length && found.length <= MOST_ROWS) {
    const frame = stack[stack.length - 1]!
    if (frame.array) {
      const { left, right, len } = frame
      const lLen = left.length
      const rLen = right.length
      let i = frame.index
      let descended = false
      while (i < len) {
        const a = i < lLen ? left[i] : undefined
        const b = i < rLen ? right[i] : undefined
        i++
        if (a === b) continue
        const key = String(i - 1)
        if (isBranch(a) && isBranch(b) && Array.isArray(a) === Array.isArray(b)) {
          frame.index = i
          path.push(key)
          pushBranch(a, b)
          descended = true
          break
        }
        found.push({ path: [...path, key], cloud: a, device: b })
        if (found.length > MOST_ROWS) return found
      }
      if (!descended) {
        stack.pop()
        if (path.length) path.pop()
      }
      continue
    }

    const { left, right, lKeys } = frame
    let descended = false
    while (frame.i < lKeys.length) {
      const key = lKeys[frame.i++]!
      const hasRight = Object.hasOwn(right, key)
      if (hasRight) frame.shared++
      const a = left[key]
      const b = hasRight ? right[key] : undefined
      if (a === b) continue
      if (isBranch(a) && isBranch(b) && Array.isArray(a) === Array.isArray(b)) {
        path.push(key)
        pushBranch(a, b)
        descended = true
        break
      }
      found.push({ path: [...path, key], cloud: a, device: b })
      if (found.length > MOST_ROWS) return found
    }
    if (descended) continue

    const rKeys = (frame.rKeys ??= Object.keys(right))
    if (rKeys.length > frame.shared) {
      while (frame.j < rKeys.length) {
        const key = rKeys[frame.j++]!
        if (Object.hasOwn(left, key)) continue
        const b = right[key]
        if (b === undefined) continue
        found.push({ path: [...path, key], cloud: undefined, device: b })
        if (found.length > MOST_ROWS) return found
      }
    }
    stack.pop()
    if (path.length) path.pop()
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

/** The values two copies of a save disagree on, side by side. */
export function Diff({ cloud, device }: { cloud: Json; device: Json }) {
  const [shown, setShown] = useState<Kind>('all')
  const filter = useRef<HTMLDivElement>(null)
  // A newer save takes this table away. The box around it stays, and keeps the focus.
  useLayoutEffect(
    () => () => {
      if (filter.current?.contains(document.activeElement)) filter.current.closest<HTMLElement>('.diff')!.focus({ preventScroll: true, focusVisible: usingKeyboard })
    },
    [],
  )
  const found = changes(cloud, device)
  const more = found.length > MOST_ROWS
  if (more) found.pop()
  const rows = (kind: Kind) => (kind === 'all' ? found : found.filter((change) => kindOf(change) === kind))
  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => rows(kind).length)
  return (
    <>
      <style>{styles}</style>
      {more && <p>Showing the first {MOST_ROWS} differences.</p>}
      {kinds.length > 2 ? (
        <div className="kinds" ref={filter} role="group" aria-label="Show">
          {kinds.map((kind) => (
            <button key={kind} type="button" aria-pressed={kind === shown} onClick={() => setShown(kind)}>
              {KINDS[kind][0]} <b>{rows(kind).length}</b>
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
            {rows(shown).map((change) => (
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
