import { createKslopClient } from 'kslop'
import type { GameId } from 'kslop/contract'
import { createFakeApi } from 'kslop/fake-api'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { art, GAMES } from './catalog'
import styles from './preview.css?inline'
import { theme } from './ui'

const game = GAMES[0]!
/** Not the game's own id, as the SDK notes a session under it when the player leaves. */
const id = 'preview' as GameId
const START = 12
const label = (stars: number) => `${stars} of 48 stars`

interface Demo {
  stars: number
}

/** The SDK the games load, talking to an API that lives in this page. */
function start(onCloudStars: (stars: number) => void) {
  const api = createFakeApi({ id: 'preview', name: 'Player One', email: 'player@example.com', avatarUrl: null })
  const client = createKslopClient<Demo>({
    gameId: id,
    schemaVersion: 1,
    localStorageKey: 'kslop.preview',
    fetch: api.fetch,
    describeSave: ({ stars }) => ({ label: label(stars) }),
    onCloudSave: ({ payload }) => onCloudStars(payload.stars),
  })
  const signIn = async () => {
    api.signedIn = true
    await client.sync()
  }
  client.openSignIn = () => void signIn()
  client.save({ stars: START })
  return { api, client, signIn }
}

export function Preview() {
  const [here, setHere] = useState(START)
  const [{ api, client, signIn }] = useState(() => start(setHere))
  const { status } = useSyncExternalStore(client.subscribe, () => client.state)
  const corner = useRef<HTMLDivElement>(null)
  const cloud = (api.saves.get(id)?.payload as Demo | undefined)?.stars

  useEffect(() => {
    const unmount = client.mountAccountBadge(corner.current!, { accent: game.accent })
    return () => {
      unmount()
      client.destroy()
    }
  }, [client])

  function playHere(won: number) {
    client.save({ stars: here + won })
    setHere(here + won)
  }

  /** Signs in first if need be, so there is a cloud save to play from. */
  async function playElsewhere(won: number) {
    await signIn()
    const { stars } = api.saves.get(id)!.payload as unknown as Demo
    await api.store(id, { stars: stars + won })
  }

  async function playBoth() {
    if (status !== 'conflict') {
      await playElsewhere(5)
      playHere(2)
      await client.getSession()
    }
    client.openConflict()
  }

  return (
    <section className="preview" style={theme(game)}>
      <style>{styles}</style>
      <div>
        <h2>What you see in a game</h2>
        <p>
          This is the account badge a game shows, and the question it asks when two devices have moved apart. Try them here. They run on
          pretend data and never touch your saves.
        </p>
        <div className="keys" data-group>
          <button className="key" type="button" onClick={() => playHere(1)}>
            Win a star here
          </button>
          <button className="key" type="button" onClick={() => void playElsewhere(3).then(() => client.getSession())}>
            Win 3 on another device
          </button>
          <button className="key" type="button" onClick={() => void playBoth()}>
            Win on both at once
          </button>
        </div>
      </div>
      <div className="demo">
        <img src={art(game.id, '1')} width={1600} height={900} alt="" loading="lazy" />
        <div className="corner" ref={corner} />
        <dl>
          <div>
            <dt>This device</dt>
            <dd>{label(here)}</dd>
          </div>
          <div>
            <dt>Cloud</dt>
            <dd>{cloud === undefined ? 'No save' : label(cloud)}</dd>
          </div>
        </dl>
      </div>
    </section>
  )
}
