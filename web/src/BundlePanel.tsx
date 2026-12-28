import type { User } from 'kslop/contract'
import { useMemo, useState } from 'react'
import { type Game, GAMES, GAMES_BY_ID } from './catalog'
import type { Side } from './export'
import { NOT_A_BUNDLE, readFile } from './check'
import { against, FOREVER, Incoming, type Question, summary, versionOf } from './import-ui'
import type { Standings } from './standing'
import { type Backup, checkEntry, importBackups } from './sync'
import { Light, When } from './ui'

/** What Export all saves puts in a file. A save that cannot be imported has the reason in its place. */
export interface Bundle {
  name: string
  exportedAt: number | null
  entries: { game: Game; source: Side | undefined; read: Backup | string }[]
}

/** The saves in a file made by Export all saves, or what to tell the player is wrong with it. */
export async function readBundle(file: File): Promise<Bundle | string> {
  const parsed = await readFile(file)
  if (typeof parsed === 'string') return parsed
  const { saves, exportedAt } = parsed
  if (!saves) return NOT_A_BUNDLE
  const ids = Object.keys(saves)
  if (!ids.length) return 'There are no saves in this file.'
  if (ids.some((id) => !Object.hasOwn(GAMES_BY_ID, id))) {
    return 'This file has a save for a game that is not on kslop, so none of it can be imported.'
  }
  const entries: Bundle['entries'] = []
  for (const game of GAMES) {
    if (!Object.hasOwn(saves, game.id)) continue
    const entry = saves[game.id]
    const read = checkEntry(game, entry, exportedAt)
    entries.push({ game, source: (entry as { source?: Side } | null)?.source, read: read ?? `This is not a ${game.name} save.` })
  }
  if (entries.every(({ read }) => typeof read === 'string')) return entries.map(({ read }) => read).join(' ')
  return { name: file.name, exportedAt, entries }
}

interface Props {
  bundle: Bundle
  user: User | null
  standings: Standings
  working: boolean
  onCancel(): void
  /** `run` resolves false when a save changed meanwhile and nothing was imported. */
  onImport(question: Omit<Question, 'run'>, ask: boolean, run: () => Promise<boolean>, done: string): void
}

/** Which of the saves in a file to import, and what each would replace. */
export function BundlePanel({ bundle: { name, exportedAt, entries }, user, standings, working, onCancel, onImport }: Props) {
  const [skipped, setSkipped] = useState<Game[]>([])
  function toggle(game: Game) {
    setSkipped((games) => games.includes(game) ? games.filter((other) => other !== game) : [...games, game])
  }

  const lights = useMemo(
    () =>
      entries.map(({ game, read }) => {
        const { device } = standings[game.id]
        if (typeof read === 'string') return
        return device ? against(read, device) : ({ light: 'off', status: 'No save on this device yet' } as const)
      }),
    [entries, standings],
  )
  const good = entries.flatMap(({ read }) => (typeof read === 'string' ? [] : [read]))
  const chosen = good.filter(({ game }) => !skipped.includes(game))
  const every = chosen.length === good.length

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
    <Incoming
      label="Saves to import"
      working={working}
      action={`Import ${chosen.length} ${chosen.length === 1 ? 'save' : 'saves'}`}
      onCancel={onCancel}
      onImport={bringIn}
      disabled={!chosen.length}
    >
      <div>
        <strong>Choose what to import</strong>
        <p className="file">{name}</p>
        {exportedAt !== null && (
          <p>
            Exported <When time={exportedAt} />.
          </p>
        )}
        {good.length > 1 && (
          <button className="every" type="button" disabled={working} onClick={() => setSkipped(every ? good.map(({ game }) => game) : [])}>
            {every ? 'Clear' : 'Select all'}
          </button>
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
                disabled={working}
                aria-checked={on}
                aria-disabled={bad || undefined}
                onClick={bad ? undefined : () => toggle(game)}
              >
                <svg width="20" height="20" aria-hidden="true">
                  {on && <path d="m5 10.5 3.5 3.5L15 6.5" fill="none" stroke="var(--obsidian)" strokeWidth="2.4" />}
                </svg>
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
    </Incoming>
  )
}
