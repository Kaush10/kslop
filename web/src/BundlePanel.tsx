import type { User } from 'kslop/contract'
import { useMemo, useState } from 'react'
import { type Game, GAMES, GAMES_BY_ID } from './catalog'
import { MAX_FILE_BYTES, type Side } from './export'
import { against, FOREVER, ImportKeys, Incoming, type Question, summary, versionOf } from './import-ui'
import type { Standings } from './standing'
import { type Backup, bundled, checkEntry, type Fields, importBackups, NOT_JSON, parse, tooLarge } from './sync'
import { Light, When } from './ui'

/** What Export all saves puts in a file. A save that cannot be imported has the reason in its place. */
export interface Bundle {
  name: string
  exportedAt: number | null
  entries: { game: Game; source: Side | undefined; read: Backup | string }[]
}

const NOT_A_BUNDLE = 'This is not a file from Export all saves. A single game’s save goes in with Import JSON, under that game.'

/** The saves in a file made by Export all saves, or what to tell the player is wrong with it. */
export async function readBundle(file: File): Promise<Bundle | string> {
  if (file.size > GAMES.length * MAX_FILE_BYTES) return tooLarge()
  const json = await parse(file)
  if (json === undefined) return `${NOT_JSON} Export all saves.`
  const saves = bundled(json)
  if (!saves) return NOT_A_BUNDLE
  const { exportedAt } = json as Fields
  if (exportedAt !== undefined && typeof exportedAt !== 'string') return NOT_A_BUNDLE
  const time = exportedAt === undefined ? null : Date.parse(exportedAt)
  if (Number.isNaN(time)) return NOT_A_BUNDLE
  const ids = Object.keys(saves)
  if (!ids.length) return 'There are no saves in this file.'
  for (let i = 0; i < ids.length; i++) {
    if (!Object.hasOwn(GAMES_BY_ID, ids[i]!)) {
      return 'This file has a save for a game that is not on kslop, so none of it can be imported.'
    }
  }
  const entries: Bundle['entries'] = []
  let valid = false
  for (let i = 0; i < GAMES.length; i++) {
    const game = GAMES[i]!
    if (!Object.hasOwn(saves, game.id)) continue
    const entry = saves[game.id]
    const read = checkEntry(game, entry)
    if (read && typeof read !== 'string') valid = true
    entries.push({ game, source: (entry as { source?: Side } | null)?.source, read: read ?? `This is not a ${game.name} save.` })
  }
  if (!valid) return entries.map(({ read }) => read).join(' ')
  return { name: file.name, exportedAt: time, entries }
}

interface Props {
  bundle: Bundle
  user: User | null
  standings: Standings
  onCancel(): void
  /** `run` resolves false when a save changed meanwhile and nothing was imported. */
  onImport(question: Omit<Question, 'run'>, ask: boolean, run: () => Promise<boolean>, done: string): void
}

/** Which of the saves in a file to import, and what each would replace. */
export function BundlePanel({ bundle: { name, exportedAt, entries }, user, standings, onCancel, onImport }: Props) {
  const [skipped, setSkipped] = useState<Game[]>([])
  const lights = useMemo(
    () =>
      entries.map(({ game, read }) => {
        const { device } = standings[game.id]
        if (typeof read === 'string') return
        return device ? against(read, device, exportedAt ?? undefined) : ({ light: 'off', status: 'No save on this device yet' } as const)
      }),
    [entries, exportedAt, standings],
  )
  const chosen = entries.flatMap(({ read }) => (typeof read === 'string' || skipped.includes(read.game) ? [] : [read]))

  function bringIn() {
    const lost = chosen.filter(({ game }) => standings[game.id].device)
    const copies = lost.map(({ game }) => {
      const device = standings[game.id].device!
      const elsewhere = user && device.owner && device.owner !== user.id
      return `${game.name} (${summary(device)}${elsewhere ? ', from another account' : ''})`
    })
    const one = lost.length === 1
    onImport(
      {
        title: `Replace ${one ? `the ${lost[0]!.game.name} save` : `${lost.length} saves`} on this device?`,
        detail: `The file takes the place of what is here: ${copies.join(', ')}. ${FOREVER}`,
        keep: one ? 'Keep it' : 'Keep them',
        act: one ? 'Replace save' : 'Replace saves',
        failure: 'Could not import the saves, so nothing has changed. This browser may be out of space.',
      },
      lost.length > 0,
      () => importBackups(chosen, user, standings),
      `Imported to this device: ${chosen.map(({ game }) => game.name).join(', ')}.`,
    )
  }

  return (
    <Incoming label="Saves to import" onCancel={onCancel}>
      <div>
        <strong>Choose what to import</strong>
        <p className="file">{name}</p>
        {exportedAt !== null && (
          <p>
            Exported <When time={exportedAt} />.
          </p>
        )}
      </div>
      <ul className="picks" data-group>
        {entries.map(({ game, source, read }, index) => {
          const { cloud, device } = standings[game.id]
          const bad = typeof read === 'string'
          const on = !bad && !skipped.includes(game)
          return (
            <li key={game.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-disabled={bad || undefined}
                onClick={() => bad || setSkipped(on ? [...skipped, game] : skipped.filter((other) => other !== game))}
              >
                <span>
                  <strong>{game.name}</strong>
                  {lights[index] && <Light standing={lights[index]} />}
                </span>
                {bad ? (
                  <span>{read}</span>
                ) : (
                  <>
                    <span>
                      {summary(read)} ({source})<small>{versionOf(game, device)}</small>
                    </span>
                    <span>
                      {device ? `${on ? 'Replaces' : 'Keeps'} ${summary(device)}` : 'Nothing is replaced'}
                      {user && <small>{cloud ? 'Cloud save stays as it is' : 'No cloud save yet'}</small>}
                    </span>
                  </>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      <ImportKeys onCancel={onCancel} onImport={bringIn} disabled={!chosen.length}>
        {`Import ${chosen.length} ${chosen.length === 1 ? 'save' : 'saves'}`}
      </ImportKeys>
    </Incoming>
  )
}
