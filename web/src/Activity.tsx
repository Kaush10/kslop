import { type Game, GAMES } from './catalog'
import { paths } from './router'
import { exact, size, type Standings } from './standing'
import { Icon, Light, Link, Play, theme, When } from './ui'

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

/** When each game was last played and how its save stands, with the way to that save and back into the latest game. */
export function Activity({ standings, onSaves }: { standings: Standings; onSaves?: boolean }) {
  const last = lastPlayed(standings)
  return (
    <section className="strip activity" data-group aria-label="Recent activity" style={last && theme(last)}>
      <ul>
        {GAMES.map((game) => {
          const { device, lastPlayedAt, latest, light, sync } = standings[game.id]
          return (
            <li key={game.id} aria-current={game === last || undefined}>
              {/* The cards above already go to the games, and the slots below already open the saves. */}
              <Link to={latest && !onSaves ? paths.saveOf(game) : paths.game(game)}>
                <strong>{game.name}</strong>
                <span>
                  {lastPlayedAt ? (
                    <>
                      Played <When time={lastPlayedAt} />
                    </>
                  ) : (
                    'Not played yet'
                  )}
                </span>
                <span title={latest?.savedAt ? `Saved ${latest === device ? 'on this device' : 'to the cloud'} ${exact(latest.savedAt)}` : undefined}>
                  <Light standing={{ light, status: sync }} />
                  <small>{latest ? `${size(latest.bytes)}, version ${latest.schemaVersion}` : 'See the game'}</small>
                </span>
              </Link>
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
          <Link className="key" to={last ? paths.saveOf(last) : paths.saves} data-entry={!last || undefined}>
            Open Saves
          </Link>
        )}
      </div>
    </section>
  )
}
