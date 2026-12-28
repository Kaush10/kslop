import { type Game, GAMES } from './catalog'
import { paths } from './router'
import { ago, type Standings } from './standing'
import { Icon, Light, Link, Play, theme } from './ui'

/** The game played last, of those that can be played or, with `begun`, of those with progress saved. */
export function lastPlayed(standings: Standings, begun = false): Game | undefined {
  let latest: Game | undefined
  let latestAt = 0
  for (let i = 0; i < GAMES.length; i++) {
    const game = GAMES[i]!
    const { lastPlayedAt: at, progress } = standings[game.id]
    if (begun ? !progress : game.locked) continue
    if (at !== null && at > latestAt) {
      latest = game
      latestAt = at
    }
  }
  return latest
}

/** When each game was last played and whether its save is up to date, with the way back into the latest. */
export function Activity({ standings, onSaves }: { standings: Standings; onSaves?: boolean }) {
  const last = lastPlayed(standings)
  return (
    <section className="strip activity" data-group aria-label="Recent activity" style={last && theme(last)}>
      <ul>
        {GAMES.map((game) => {
          const { lastPlayedAt, light, sync } = standings[game.id]
          return (
            <li key={game.id} aria-current={game === last || undefined}>
              <strong>{game.name}</strong>
              <Light standing={{ light, status: sync }} />
              <span>{lastPlayedAt ? `Played ${ago(lastPlayedAt)}` : 'Not played yet'}</span>
            </li>
          )
        })}
      </ul>
      <div className="keys">
        {last ? (
          <Play game={last} className="key" aria-label={`Jump back in to ${last.name}`} data-entry>
            Jump back in
          </Play>
        ) : (
          <button className="key" type="button" disabled>
            <Icon name="play" />
            Jump back in
          </button>
        )}
        {!onSaves && (
          <Link className="key" to={last ? paths.saveOf(last) : paths.saves}>
            Open Saves
          </Link>
        )}
      </div>
    </section>
  )
}
