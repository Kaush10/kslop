import type { Json } from 'kslop/contract'
import styles from './diff.css?inline'

/** One value the two copies do not share. A side that does not have it at all is undefined. */
export interface Change {
  path: string[]
  cloud: Json | undefined
  device: Json | undefined
}

type Branch = Record<string, Json>
const isBranch = (value: Json | undefined): value is Branch => typeof value === 'object' && value !== null

/** Past this the table is no longer something to read. */
const MOST_ROWS = 200
const MOST_TEXT = 120

function* fields(cloud: Branch, device: Branch) {
  for (const key in cloud) {
    if (Object.hasOwn(cloud, key)) yield { key, cloud: cloud[key], device: Object.hasOwn(device, key) ? device[key] : undefined }
  }
  for (const key in device) {
    if (Object.hasOwn(device, key) && !Object.hasOwn(cloud, key)) yield { key, cloud: undefined, device: device[key] }
  }
}

/** Walk depth first, copying a path only for a difference. One extra row tells us there is more. */
export function changes(cloud: Json | undefined, device: Json | undefined): Change[] {
  const found: Change[] = []
  const stack: ReturnType<typeof fields>[] = []
  const path: string[] = []
  function visit(left: Json | undefined, right: Json | undefined) {
    if (left === right) return
    if (isBranch(left) && isBranch(right) && Array.isArray(left) === Array.isArray(right)) stack.push(fields(left, right))
    else found.push({ path: [...path], cloud: left, device: right })
  }

  visit(cloud, device)
  while (stack.length && found.length <= MOST_ROWS) {
    const next = stack.at(-1)!.next()
    if (next.done) {
      stack.pop()
      continue
    }
    path.length = stack.length - 1
    path.push(next.value.key)
    visit(next.value.cloud, next.value.device)
  }
  return found
}

const Value = ({ value }: { value: Json | undefined }) => {
  if (value === undefined) return <td data-none>Not there</td>
  const text = JSON.stringify(value)
  return <td>{text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)}…` : text}</td>
}

/** The values two copies of a save disagree on, side by side. */
export function Diff({ cloud, device }: { cloud: Json; device: Json }) {
  const found = changes(cloud, device)
  const more = found.length > MOST_ROWS
  if (more) found.pop()
  const onlyCloud = found.filter((change) => change.device === undefined).length
  const onlyDevice = found.filter((change) => change.cloud === undefined).length
  const both = found.length - onlyCloud - onlyDevice
  const counts = [both && `${both} changed`, onlyCloud && `${onlyCloud} only in the cloud`, onlyDevice && `${onlyDevice} only on this device`]
  return (
    <>
      <style>{styles}</style>
      <p>
        {more && `Showing the first ${MOST_ROWS} differences. `}
        {found.length ? counts.filter(Boolean).join(', ') : 'Every value is the same. Only their order or the save version differs.'}
      </p>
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
            {found.map((change) => (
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
