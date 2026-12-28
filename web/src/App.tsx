import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { type Account, refresh, useAccount } from './account'
import { lastPlayed } from './Activity'
import { GAMES } from './catalog'
import { focusOn, gamepads, listenForKeys, preloadNav, usingKeyboard } from './focus'
import { Home } from './Home'
import { GameView, load, Saves, Support } from './load'
import { back, lastLink, paths, useRoute } from './router'
import type { Shortcuts as ShortcutsSheet } from './Shortcuts'
import { allStandings, standingKeys } from './standing'
import { Icon, Link } from './ui'

const TABS = [
  ['home', 'Library', 'library'],
  ['saves', 'Saves', 'saves'],
  ['support', 'Support', 'support'],
] as const

export function App() {
  const route = useRoute()
  const account = useAccount()
  const standings = useMemo(() => allStandings(account), [account])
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

  useEffect(() => {
    void refresh()
    // A player comes back from a game to this same page, with a newer save.
    const onReturn = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const onRestore = ({ persisted }: PageTransitionEvent) => {
      if (persisted) void refresh()
    }
    const onOnline = () => void refresh()
    // A single save can update several slots and its sync note together.
    let timer: number | undefined
    const onStorage = ({ key }: StorageEvent) => {
      if (key !== null && !standingKeys.has(key)) return
      clearTimeout(timer)
      timer = window.setTimeout(refresh, 100)
    }
    addEventListener('storage', onStorage)
    document.addEventListener('visibilitychange', onReturn)
    addEventListener('pageshow', onRestore)
    addEventListener('online', onOnline)
    return () => {
      clearTimeout(timer)
      removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', onReturn)
      removeEventListener('pageshow', onRestore)
      removeEventListener('online', onOnline)
    }
  }, [])

  useEffect(() => {
    // Once this page has all it needs, the others are fetched too, so that opening one does not have to wait.
    const preload = () => {
      ;(['game', 'saves'] as const).forEach((view) => load(view)?.catch(() => {}))
      void preloadNav()
    }
    if (document.readyState === 'complete') return preload()
    addEventListener('load', preload, { once: true })
    return () => removeEventListener('load', preload)
  }, [])

  useEffect(() => {
    // A change of focus or page supersedes a sheet that has not arrived yet.
    addEventListener('focusin', cancel)
    const stop = listenForKeys(() => pending.current ? cancel() : route.view !== 'home' && back(), showShortcuts)
    return () => {
      cancel()
      removeEventListener('focusin', cancel)
      stop()
    }
  }, [route])

  useEffect(() => {
    // Nothing runs until a controller is there, and it stops when the last one goes.
    const onGamepad = () => void import('./gamepad').catch(() => {})
    addEventListener('gamepadconnected', onGamepad)
    if (gamepads().some(Boolean)) onGamepad()
    return () => removeEventListener('gamepadconnected', onGamepad)
  }, [])

  const arrived = useRef(false)
  useEffect(() => {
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
      if (!link && route.view === 'game') target?.scrollIntoView({ block: 'nearest' })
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
      <TopBar view={route.view} account={account} />
      {route.view === 'home' && <Home game={spotlight} onSelect={setChosen} standings={standings} />}
      {route.view === 'game' &&
        (GameView ? <GameView key={route.game.id} game={route.game} standing={standings[route.game.id]} /> : <Missing title={route.game.name} />)}
      {route.view === 'saves' && (Saves ? <Saves first={route.game} account={account} standings={standings} /> : <Missing title="Saves" />)}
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
        <span className="quick" aria-hidden="true">
          <kbd>P</kbd>
          Play
        </span>
        <span aria-hidden="true">
          <kbd>←</kbd>
          <kbd>→</kbd>
          <kbd>↑</kbd>
          <kbd>↓</kbd>
          Move
        </span>
        <span aria-hidden="true">
          <kbd>Enter</kbd>
          {route.view === 'home' ? 'Open' : 'Choose'}
        </span>
        {route.view !== 'home' && (
          <span aria-hidden="true">
            <kbd>Esc</kbd>
            Back
          </span>
        )}
      </footer>
      {Sheet && <Sheet dialog={dialog} />}
    </>
  )
}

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

function TopBar({ view, account: { status, user } }: { view: string; account: Account }) {
  return (
    <div className="topbar" data-group>
      <Link className="wordmark" to={paths.home} aria-label="kslop home">
        kslop
      </Link>
      <nav>
        {TABS.map(([id, label, icon]) => {
          const to = paths[id]
          const on = id === 'home' ? view === 'home' || view === 'game' : view === id
          return (
            <Link key={to} to={to} aria-current={on ? 'page' : undefined} data-entry={on || undefined}>
              <Icon name={icon} />
              {label}
            </Link>
          )
        })}
      </nav>
      <Link className="me" to={paths.saves}>
        {status === 'signed-in' && user ? (
          <>
            {user.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <span aria-hidden="true">{user.name.slice(0, 1)}</span>}
            {user.name}
          </>
        ) : (
          { loading: '', guest: 'Sign in', offline: 'Offline', 'signed-in': '' }[status]
        )}
      </Link>
    </div>
  )
}
