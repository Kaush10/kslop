import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { type Game, GAMES, art } from './catalog'
import { type Control, DETAILS, DEVICES, type Device } from './details'
import { ActionIcon, useExport } from './export'
import { focusOn, gamepads, shortcut, usingKeyboard } from './focus'
import type { Lightbox } from './Lightbox'
import styles from './game.css?inline'
import { media, paths } from './router'
import { exact, type Standings } from './standing'
import { Hero, Light, Link, Logo, Play, Progress, theme, When } from './ui'
import { frameNamed, useStrip } from './useStrip'

export function GameView({ game, standings }: { game: Game; standings: Standings }) {
  const standing = standings[game.id]
  const { lastPlayedAt, sessions, progress, cloud, device, light, status, sync } = standing
  const played = [sessions.cloud && `${sessions.cloud} in the cloud`, sessions.device && `${sessions.device} on this device`].filter(Boolean)
  // The longer wording says it all, unless the two copies have moved apart.
  const settled = status.startsWith(sync)
  const { about, controls } = DETAILS[game.id]
  const { exportSave, exported } = useExport(game, standing)

  return (
    <main className="game" style={theme(game)}>
      <style>{styles}</style>
      <header className="banner">
        <div className="stage">
          <Hero game={game} active />
        </div>
        <h1>
          <Logo game={game} />
        </h1>
      </header>

      <section className="playbar" data-group aria-label="Play">
        <Play game={game} data-first data-entry>
          PLAY
        </Play>
        <dl>
          <div>
            <dt>Last played</dt>
            <dd>
              {lastPlayedAt ? <When time={lastPlayedAt} /> : 'Not yet'}
              <small>{lastPlayedAt && exact(lastPlayedAt)}</small>
            </dd>
          </div>
          <div>
            <dt>Sessions</dt>
            <dd>
              {played[0] ?? 'None recorded'}
              <small>{played[1]}</small>
            </dd>
          </div>
          <div>
            <dt>Progress</dt>
            <dd>
              {progress?.label ?? 'Not started'}
              <Progress value={progress?.progress ?? 0} />
            </dd>
          </div>
          <div>
            <dt>Save</dt>
            <dd>
              <Light standing={{ light, status: settled ? status : sync }} />
              <small>{settled ? cloud && exact(cloud.updatedAt) : status}</small>
            </dd>
          </div>
        </dl>
        <div className="keys">
          <button className="key" type="button" disabled={!cloud && !device} onClick={exportSave}>
            <ActionIcon name="export" />
            Export save
          </button>
          {cloud || device ? (
            <Link className="key" to={paths.saveOf(game)}>
              Manage save
            </Link>
          ) : (
            <button className="key" type="button" disabled>
              Manage save
            </button>
          )}
          <p className={exported === false ? 'notice' : 'done'} role="status">
            {exported !== undefined && (exported ? `Exported ${game.name} (${exported}).` : 'Could not export. Check your connection.')}
          </p>
        </div>
      </section>

      <div className="details">
        <Showcase game={game} />
        <section className="about">
          <p className="lead">{game.line}</p>
          <p>{about}</p>
        </section>
        {controls.length > 0 && <Controls controls={controls} />}
      </div>
      <Siblings game={game} standings={standings} />
    </main>
  )
}

/** The games either side of this one, going round at both ends as the Library does. */
function Siblings({ game, standings }: { game: Game; standings: Standings }) {
  const at = GAMES.indexOf(game)
  const link = (rel: 'prev' | 'next', other: Game) => {
    const { light, sync } = standings[other.id]
    return (
      <Link rel={rel} to={paths.game(other)} style={theme(other)}>
        <ActionIcon name={rel === 'prev' ? 'previous' : 'next'} />
        <span>
          <small>{rel === 'prev' ? 'Previous game' : 'Next game'}</small>
          {other.name}
          <small>
            <Light standing={{ light, status: sync }} />
          </small>
        </span>
      </Link>
    )
  }
  return (
    <nav className="siblings" data-group aria-label="More games">
      {link('prev', GAMES.at(at - 1)!)}
      {link('next', GAMES[(at + 1) % GAMES.length]!)}
    </nav>
  )
}

/** How far a press can wander and still be a click. Any further is a drag, which opens nothing. */
const DRAG = 10

/** A strip of screenshots that scrolls sideways under a finger, with a thumbnail for each. Any of them opens full screen. */
function Showcase({ game }: { game: Game }) {
  const { shots, shotHeight } = DETAILS[game.id]
  const reel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [at, setAt] = useState(0)
  /** Here only while it is open. */
  const [Large, setLarge] = useState<typeof Lightbox>()
  /** The frame that would not open, whose caption says so. */
  const [failed, setFailed] = useState<number>()

  // A second click can blur the button in Safari. Reuse the same download even if focus left and came back.
  const pending = useRef<'open' | 'cancelled'>(undefined)
  const pressed = useRef<PointerEvent>(undefined)
  const release = () => { pressed.current = undefined }
  const near = ({ clientX, clientY }: MouseEvent) => {
    const start = pressed.current
    return start && Math.hypot(clientX - start.clientX, clientY - start.clientY) <= DRAG
  }
  const { frame, show, jump, onScroll } = useStrip(reel, at, setAt)

  const picture = (index: number, alt: string, full = false) => (
    <img
      src={art(game.id, String(index + 1))}
      width={1600}
      height={shotHeight}
      alt={alt}
      {...(full ? { draggable: false } : { loading: 'lazy', decoding: 'async', fetchPriority: 'low' } as const)}
    />
  )
  const pictures = (full: boolean) => shots.map((caption, index) => <li key={caption}>{picture(index, caption, full)}</li>)

  /** Safari does not focus a button that is clicked, and rings one that gets the focus any other way. */
  const focusTrigger = () => trigger.current!.focus({ preventScroll: true, focusVisible: usingKeyboard })

  async function enlarge() {
    focusTrigger()
    if (pending.current) {
      pending.current = 'open'
      return
    }
    // The previous dialog may already be closed, with its close event still queued.
    if (Large) setLarge(undefined)
    pending.current = 'open'
    const loaded = await import('./Lightbox').catch(() => undefined)
    const open = pending.current === 'open'
    pending.current = undefined
    if (!open || !trigger.current) return
    setFailed(loaded ? undefined : frame())
    if (!loaded) return
    jump(frame())
    setLarge(() => loaded.Lightbox)
  }

  return (
    <section
      className="showcase"
      aria-label="Screenshots"
      style={{ '--wide': 1600 / shotHeight } as CSSProperties}
      onKeyDown={(event) => {
        const to = frameNamed(event.key, shots.length)
        if (to === undefined || !shortcut(event.nativeEvent)) return
        event.preventDefault()
        jump(to)
        // On a thumbnail, the ring goes with the picture. The picture itself keeps it.
        focusOn(document.activeElement?.closest('.thumbs')?.querySelectorAll('button')[to])
      }}
    >
      <div className="reel" ref={reel} tabIndex={-1} onScroll={Large ? undefined : onScroll}>
        <button
          className="enlarge"
          type="button"
          ref={trigger}
          aria-haspopup="dialog"
          aria-label={`View full screen: ${shots[at]}`}
          onPointerDown={({ nativeEvent }) => {
            pressed.current = nativeEvent.isPrimary ? nativeEvent : undefined
          }}
          onPointerMove={({ nativeEvent }) => {
            if (pressed.current && !near(nativeEvent)) release()
          }}
          onPointerCancel={release}
          onPointerLeave={({ buttons, pointerType }) => {
            // A finger leaves on release, before its click.
            if (buttons || pointerType === 'mouse') release()
          }}
          onClick={({ detail, nativeEvent }) => {
            if (!detail || near(nativeEvent)) void enlarge()
            release()
          }}
          onBlur={() => {
            if (pending.current) pending.current = 'cancelled'
          }}
        >
          <ActionIcon name="enlarge" />
        </button>
        <ul>{pictures(false)}</ul>
      </div>
      <p className="caption">
        <small>
          {at + 1} / {shots.length}
        </small>
        {failed === at ? (
          <span className="notice" role="alert">
            Could not open this full screen. Check your connection, then refresh.
          </span>
        ) : (
          shots[at]
        )}
      </p>
      <div className="thumbs" data-group>
        {shots.map((caption, index) => {
          const select = () => show(index, 'auto')
          return (
            <button
              key={caption}
              type="button"
              aria-label={caption}
              aria-current={index === at}
              tabIndex={index === at ? 0 : -1}
              data-entry={index === at || undefined}
              onClick={select}
              onFocus={select}
            >
              {picture(index, '')}
            </button>
          )
        })}
      </div>
      {Large && (
        <Large
          game={game}
          shots={shots}
          at={at}
          onStep={jump}
          onClose={() => {
            if (!usingKeyboard && document.activeElement === trigger.current) {
              // The browser has given the focus back, and only a new one can go without the ring.
              trigger.current!.blur()
              focusTrigger()
            }
            setLarge(undefined)
          }}
        >
          {pictures(true)}
        </Large>
      )}
    </section>
  )
}

/** The device in the player's hands: a finger, then a controller that is connected, then the keyboard. */
function inHand(): Device {
  if (media('(pointer: coarse)')?.matches) return 'Touch'
  return gamepads().some((pad) => pad?.connected) ? 'Gamepad' : 'Keyboard'
}

/** What the player chose instead, which stays as they go from one game to the next. */
let chosen: Device | undefined

/** Wide screens show every device side by side. Narrow ones show the chosen device alone. */
function Controls({ controls }: { controls: Control[] }) {
  const [device, setDevice] = useState(() => chosen ?? inHand())
  useEffect(() => {
    const follow = () => setDevice(chosen ?? inHand())
    addEventListener('gamepadconnected', follow)
    addEventListener('gamepaddisconnected', follow)
    return () => {
      removeEventListener('gamepadconnected', follow)
      removeEventListener('gamepaddisconnected', follow)
    }
  }, [])
  const cell = (keys: string[] | string | undefined) => {
    if (keys === undefined) return <span className="none">None</span>
    return typeof keys === 'string' ? keys : keys.map((key) => <kbd key={key}>{key}</kbd>)
  }

  return (
    <section className="controls">
      <h2>Controls</h2>
      <div className="segments" data-group role="group" aria-label="Show controls for">
        {DEVICES.map((name) => (
          <button key={name} type="button" aria-pressed={name === device} onClick={() => setDevice((chosen = name))}>
            {name}
          </button>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">Action</th>
            {DEVICES.map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {controls.map((control) => (
            <tr key={control.does}>
              <th scope="row">{control.does}</th>
              {DEVICES.map((name) => (
                <td key={name} data-current={name === device || undefined}>
                  {cell(control[name])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
