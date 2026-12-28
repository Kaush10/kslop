import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { type Account, refresh, useAccount } from './account'
import { lastPlayed } from './Activity'
import { GAMES } from './catalog'
import { discardKeys, focusOn, gamepads, listenForKeys, preloadNav, usingKeyboard } from './focus'
import { Home } from './Home'
import { GameView, load, Saves, Support } from './load'
import { back, lastLink, paths, useRoute } from './router'
import type { Shortcuts as ShortcutsSheet } from './Shortcuts'
import { allStandings, standingKeys, type Standings } from './standing'
import { Avatar, Icon, Link } from './ui'

const TABS = [
  ['home', 'Library', 'library'],
  ['saves', 'Saves', 'saves'],
  ['support', 'Support', 'support'],
] as const

export function App() {
  const route = useRoute()
  const account = useAccount()
  const [minute, setMinute] = useState(0)
  const standings = useMemo(() => allStandings(account), [account, minute])
  const [chosen, setChosen] = useState('game' in route ? route.game : undefined)
  // Until the player chooses, the storefront is on the game to carry on with, which the account may know better.
  const spotlight = chosen ?? lastPlayed(standings, true) ?? lastPlayed(standings) ?? GAMES[0]!

  const [Sheet, setSheet] = useState<typeof ShortcutsSheet>()
  const dialog = useRef<HTMLDialogElement>(null)
  const pending = useRef<Promise<typeof import('./Shortcuts')>>(undefined)
  function cancel() {
    pending.current = undefined
  }

  async function showShortcuts() {
    if (dialog.current?.open) return dialog.current.close()
    if (document.querySelector('dialog[open]')) return
    if (pending.current) return cancel()
    if (!dialog.current) {
      const request = import('./Shortcuts')
      pending.current = request
      const loaded = await request.catch(() => undefined)
      if (pending.current !== request) return
      cancel()
      if (!loaded || document.querySelector('dialog[open]')) return
      flushSync(() => setSheet(() => loaded.Shortcuts))
    }
    dialog.current!.showModal()
  }

  const onBack = useEffectEvent(() => pending.current ? cancel() : route.view !== 'home' && back())

  useEffect(() => {
    void refresh()
    // Keep relative times current without polling the account.
    const clock = setInterval(() => setMinute((minute) => minute + 1), 60_000)
    const controller = new AbortController()
    const options = { signal: controller.signal }
    addEventListener('focusin', cancel, options)
    listenForKeys(onBack, showShortcuts, controller.signal)
    // A player comes back from a game to this same page, with a newer save.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void refresh()
    }, options)
    addEventListener('pageshow', ({ persisted }) => {
      if (persisted) void refresh()
    }, options)
    addEventListener('online', refresh, options)
    // A single save can update several slots and its sync note together.
    let timer: number | undefined
    addEventListener('storage', ({ key }) => {
      if (key !== null && !standingKeys.has(key)) return
      clearTimeout(timer)
      timer = window.setTimeout(refresh, 100)
    }, options)

    // Once this page has all it needs, the others are fetched too, so that opening one does not have to wait.
    const preload = () => {
      load('game')?.catch(() => {})
      load('saves')?.catch(() => {})
      void preloadNav()
    }
    if (document.readyState === 'complete') preload()
    else addEventListener('load', preload, { ...options, once: true })

    const onGamepad = () => void import('./gamepad').catch(() => {})
    addEventListener('gamepadconnected', onGamepad, options)
    if (gamepads().some(Boolean)) onGamepad()
    return () => {
      cancel()
      discardKeys()
      clearInterval(clock)
      clearTimeout(timer)
      controller.abort()
    }
  }, [])

  const arrived = useRef(false)
  useEffect(() => {
    // Pending shortcuts and navigation belong to the page that received them.
    cancel()
    discardKeys()
    document.title =
      route.view === 'game'
        ? `${route.game.name} on kslop`
        : { home: 'kslop', saves: 'Saves on kslop', support: 'Support kslop' }[route.view]
    // The way back leads to the game that was on show.
    if (route.view === 'game') setChosen(route.game)
    else if (route.view !== 'home' && arrived.current) setChosen(spotlight)
    const enter = () => {
      if (!usingKeyboard) return
      const link = lastLink()
      const target = link ?? document.querySelector<HTMLElement>('[data-first]')
      focusOn(target, { preventScroll: !link })
      if (!link) target?.scrollIntoView({ block: 'nearest' })
    }
    if (dialog.current?.open) {
      // History can move while a modal still makes the new page inert.
      dialog.current.addEventListener('close', enter, { once: true })
      dialog.current.close()
    } else if (arrived.current) enter()
    arrived.current = true
  }, [route])

  return (
    <>
      <TopBar view={route.view} account={account} standings={standings} />
      {route.view === 'home' && <Home game={spotlight} onSelect={setChosen} standings={standings} />}
      {route.view === 'game' &&
        (GameView ? <GameView key={route.game.id} game={route.game} standings={standings} /> : <Missing title={route.game.name} />)}
      {route.view === 'saves' && (Saves ? <Saves route={route} account={account} standings={standings} /> : <Missing title="Saves" />)}
      {route.view === 'support' && (Support ? <Support /> : <Missing title="Support" />)}
      <footer className="legend">
        <button
          type="button"
          onClick={({ currentTarget }) => {
            // Safari does not focus a button that is clicked, and then has nowhere to go back to.
            currentTarget.focus()
            showShortcuts()
          }}
        >
          <kbd aria-hidden="true">?</kbd>
          Shortcuts
        </button>
        {/* First of the hints, which are set from the right, so the others stay put as it comes and goes. */}
        <Hint className="quick" keys="P">
          Play
        </Hint>
        {route.view === 'game' ? (
          <Hint keys="PgUp PgDn" pad="LB RB">
            Prev/Next
          </Hint>
        ) : (
          <>
            <Hint keys="← → ↑ ↓">Move</Hint>
            <Hint className="enter" keys="Enter">
              {route.view === 'home' ? (
                <>
                  <span>Open</span>
                  <span>Details</span>
                </>
              ) : (
                'Select'
              )}
            </Hint>
          </>
        )}
        {route.view === 'home' ? (
          <Hint keys="1–4" pad="LB RB">
            Switch
          </Hint>
        ) : (
          <Hint keys="Esc" pad="B">
            Back
          </Hint>
        )}
      </footer>
      {Sheet && <Sheet dialog={dialog} />}
    </>
  )
}

const caps = (keys: string, className?: string) =>
  keys.split(' ').map((key) => (
    <kbd key={key} className={className}>
      {key}
    </kbd>
  ))

/** What some keys do on this page, and a controller's buttons for the same where they are not a given. */
const Hint = ({ keys, pad, className, children }: { keys: string; pad?: string; className?: string; children: ReactNode }) => (
  <span className={className} aria-hidden="true">
    {caps(keys)}
    {pad && <>/{caps(pad, 'pad')}</>}
    {children}
  </span>
)

/** Shown only when a page was opened by its address and the rest of it never came. */
const Missing = ({ title }: { title: string }) => (
  <main className="saves">
    <header>
      <h1>{title}</h1>
      <p className="notice" role="alert">
        Could not open this page. Check your connection, then refresh.
      </p>
    </header>
  </main>
)

function TopBar({ view, account: { status, user }, standings }: { view: string; account: Account; standings: Standings }) {
  const waiting = GAMES.filter(({ id }) => standings[id].light === 'warn').length
  return (
    <div className="topbar" data-group>
      <Link className="wordmark" to={paths.home} aria-label="kslop home">
        kslop
      </Link>
      <nav>
        {TABS.map(([id, label, icon]) => {
          const to = paths[id]
          const on = id === 'home' ? view === 'home' || view === 'game' : view === id
          const warn = id === 'saves' && waiting > 0
          return (
            <Link
              key={to}
              to={to}
              aria-label={warn ? `${label} (${waiting} ${waiting === 1 ? 'game needs' : 'games need'} attention)` : undefined}
              aria-current={on ? 'page' : undefined}
              data-entry={on || undefined}
            >
              <Icon name={icon} />
              {label}
              {warn && <span className="light" data-light="warn" />}
            </Link>
          )
        })}
      </nav>
      <Link className="me" to={paths.saves}>
        {user ? (
          <>
            <Avatar user={user} />
            {user.name}
          </>
        ) : (
          status === 'guest' ? 'Sign in' : status === 'offline' ? 'Offline' : ''
        )}
      </Link>
    </div>
  )
}
