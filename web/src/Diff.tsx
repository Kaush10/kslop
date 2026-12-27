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

/** Every value that differs, by where it is in the save. The order of fields does not count. */
export function changes(cloud: Json | undefined, device: Json | undefined, path: string[] = []): Change[] {
  if (cloud === device) return []
  if (!isBranch(cloud) || !isBranch(device) || Array.isArray(cloud) !== Array.isArray(device)) return [{ path, cloud, device }]
  const keys = new Set([...Object.keys(cloud), ...Object.keys(device)])
  return [...keys].flatMap((key) => changes(cloud[key], device[key], [...path, key]))
}

/** Past this the table is no longer something to read. */
const MOST_ROWS = 200
const MOST_TEXT = 120

const Value = ({ value }: { value: Json | undefined }) => {
  if (value === undefined) return <td data-none>Not there</td>
  const text = JSON.stringify(value)
  return <td>{text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)}…` : text}</td>
}

/** The values two copies of a save disagree on, side by side. */
export function Diff({ cloud, device }: { cloud: Json; device: Json }) {
  const found = changes(cloud, device)
  const onlyCloud = found.filter((change) => change.device === undefined).length
  const onlyDevice = found.filter((change) => change.cloud === undefined).length
  const both = found.length - onlyCloud - onlyDevice
  const counts = [both && `${both} changed`, onlyCloud && `${onlyCloud} only in the cloud`, onlyDevice && `${onlyDevice} only on this device`]
  return (
    <>
      <style>{styles}</style>
      <p>{found.length ? counts.filter(Boolean).join(', ') : 'Every value is the same. Only their order or the save version differs.'}</p>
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
            {found.slice(0, MOST_ROWS).map((change) => (
              <tr key={JSON.stringify(change.path)}>
                <th scope="row">{change.path.join(' › ')}</th>
                <Value value={change.cloud} />
                <Value value={change.device} />
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {found.length > MOST_ROWS && <p>And {found.length - MOST_ROWS} more. Export both copies to see them all.</p>}
    </>
  )
}
