import type { GameId } from 'kslop/contract'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Activity } from './Activity'
import { type Game, GAMES, art } from './catalog'
import { focusOn, shortcut } from './focus'
import { paths } from './router'
import { ago, inBrief, type Standing, type Standings } from './standing'
import { Hero, Light, Link, Logo, Play, Progress, theme } from './ui'

/** How far a finger has to travel sideways to change the game. */
const SWIPE = 48
/** How long a mouse has to rest on a card. A mouse on its way across the shelf to PLAY changes nothing. */
const REST = 90

/** A locked game says why, however its save stands. */
const lightOf = ({ locked }: Game, standing: Standing) => (locked ? { light: 'off' as const, status: locked } : inBrief(standing))

interface Props {
  game: Game
  onSelect(game: Game): void
  standings: Standings
}

export function Home({ game, onSelect, standings }: Props) {
  const [mounted, setMounted] = useState<GameId[]>(() => [game.id])
  // The art of a game stays, for the next to fade in over.
  if (!mounted.includes(game.id)) setMounted([...mounted, game.id])
  const hero = useRef<HTMLElement>(null)
  const touch = useRef({ x: 0, y: 0 })
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined)
  const cancelHover = () => clearTimeout(resting.current)
  useEffect(() => cancelHover, [])

  const preload = (other: Game) => setMounted((seen) => (seen.includes(other.id) ? seen : [...seen, other.id]))
  /** A locked game has a different key in place of PLAY, so the focus is handed from one to the other. */
  const turn = (other: Game) => {
    cancelHover()
    const from = document.activeElement
    flushSync(() => onSelect(other))
    if (!from?.isConnected) focusOn(hero.current!.querySelector<HTMLElement>('[data-entry]'))
  }
  const step = (by: number) => turn(GAMES[(GAMES.indexOf(game) + by + GAMES.length) % GAMES.length]!)
  const { progress, lastPlayedAt } = standings[game.id]

  return (
    <main className="home" style={theme(game)} onFocusCapture={cancelHover}>
      <div className="stage">
        {GAMES.filter((other) => mounted.includes(other.id)).map((other) => (
          <Hero key={other.id} game={other} className={other === game ? 'on' : ''} />
        ))}
      </div>

      <section
        className="hero"
        ref={hero}
        data-group
        aria-label="Spotlight"
        // A game someone is about to play does not change under them.
        onFocus={() => onSelect(game)}
        onPointerDown={({ clientX, clientY }) => {
          touch.current = { x: clientX, y: clientY }
        }}
        onPointerUp={({ pointerType, clientX, clientY }) => {
          const across = clientX - touch.current.x
          if (pointerType === 'mouse' || Math.abs(across) < SWIPE || Math.abs(across) < Math.abs(clientY - touch.current.y)) return
          step(across < 0 ? 1 : -1)
        }}
        onKeyDown={(event) => {
          // Alt and an arrow is the browser's own way back.
          if (!shortcut(event.nativeEvent)) return
          // Past the last button on either side is the next game.
          const edge = { ArrowLeft: 'data-entry', ArrowRight: 'data-last' }[event.key]
          if (!edge || !event.currentTarget.querySelector(`[${edge}]`)?.contains(document.activeElement)) return
          event.preventDefault()
          step(event.key === 'ArrowRight' ? 1 : -1)
        }}
      >
        <div className="pitch" key={game.id}>
          <h1>
            <Logo game={game} />
          </h1>
          <p>{game.line}</p>
          <div className="readout">
            <Light standing={lightOf(game, standings[game.id])} />
            {!game.locked && progress && (
              <span>
                {progress.label}
                {progress.progress !== undefined && <Progress value={progress.progress} />}
              </span>
            )}
            {!game.locked && lastPlayedAt && <span>Played {ago(lastPlayedAt)}</span>}
          </div>
        </div>
        <div className="keys">
          <Play game={game} data-entry>
            PLAY
          </Play>
          <Link className="key" to={paths.game(game)} data-last>
            Details
          </Link>
        </div>
        <div className="ticks" role="group" aria-label="Choose a game">
          {GAMES.map((other) => (
            <button key={other.id} type="button" aria-label={other.name} aria-current={other === game} onClick={() => turn(other)} />
          ))}
        </div>
      </section>

      <ul className="shelf" data-group aria-label="Library">
        {GAMES.map((other) => {
          const standing = standings[other.id]
          const { progress, lastPlayedAt } = standing
          const played = lastPlayedAt && (
            <span className="played">
              <span>Played </span>
              {ago(lastPlayedAt)}
            </span>
          )
          return (
            <li key={other.id} className="card" style={theme(other)}>
              <Link
                to={paths.game(other)}
                aria-current={other === game}
                // Tab stops at the chosen card, and the arrow keys go to the rest.
                tabIndex={other === game ? 0 : -1}
                {...(other === game && { 'data-entry': true, 'data-first': true })}
                onFocus={() => onSelect(other)}
                onPointerEnter={({ pointerType }) => {
                  if (pointerType === 'mouse' && other !== game) preload(other)
                }}
                onPointerMove={({ pointerType }) => {
                  cancelHover()
                  if (pointerType === 'mouse' && other !== game) resting.current = setTimeout(turn, REST, other)
                }}
                onPointerLeave={cancelHover}
              >
                <span className="shot">
                  <img src={art(other.id, 'card')} width={720} height={405} alt="" draggable={false} decoding="async" fetchPriority="low" />
                  {(progress || played) && (
                    <span className="tally">
                      <span>{progress?.label}</span>
                      {played}
                      {progress?.progress !== undefined && <Progress value={progress.progress} />}
                    </span>
                  )}
                </span>
                <strong>{other.name}</strong>
                <Light standing={lightOf(other, standing)} />
                {/* A phone has no room for it on the picture. */}
                {played}
              </Link>
              {/* The keyboard reaches the same thing through the big PLAY. */}
              <Play game={other} tabIndex={-1} />
            </li>
          )
        })}
      </ul>
      <Activity standings={standings} />
    </main>
  )
}
