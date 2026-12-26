import { flushSync } from 'react-dom'
import { useSyncExternalStore } from 'react'
import { type Game, GAMES } from './catalog'

export type Route =
  | { view: 'home' }
  | { view: 'game'; game: Game }
  /** With the game whose save to open first, if the link named one. */
  | { view: 'saves'; game: Game | undefined }
  | { view: 'support' }

const BASE = import.meta.env.BASE_URL
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

export const paths = {
  home: BASE,
  saves: `${BASE}saves/`,
  saveOf: (game: Game) => `${BASE}saves/#${game.id}`,
  support: `${BASE}support/`,
  game: (game: Game) => `${BASE}games/${game.id}/`,
}

/** Addresses come from links and typing. Anything unknown is the storefront. */
function parse({ pathname, hash }: Location): Route {
  const [first, second] = pathname.slice(BASE.length).split('/')
  const find = (wanted: string | undefined) => GAMES.find(({ id }) => id === wanted)
  if (first === 'saves') return { view: 'saves', game: find(hash.slice(1)) }
  if (first === 'support') return { view: 'support' }
  const game = first === 'games' && find(second)
  return game ? { view: 'game', game } : { view: 'home' }
}

let route = parse(location)
const listeners = new Set<() => void>()

function show(update?: () => void) {
  const apply = () => {
    update?.()
    route = parse(location)
    flushSync(() => listeners.forEach((notify) => notify()))
    if (update) scrollTo(0, 0)
  }
  if (!document.startViewTransition || reducedMotion.matches) return apply()
  // Moving on before one screen has faded in skips the rest of the fade, which the browser reports as a rejection.
  document.startViewTransition(apply).ready.catch(() => {})
}

/** How many screens deep this tab is, to know whether going back stays on the storefront. */
const depth = () => (history.state as { depth: number } | null)?.depth ?? 0

export function navigate(path: string): void {
  if (path !== location.pathname + location.hash) show(() => history.pushState({ depth: depth() + 1 }, '', path))
}

export function back(): void {
  if (depth() > 0) history.back()
  else navigate(paths.home)
}

addEventListener('popstate', () => show())

export const useRoute = () =>
  useSyncExternalStore(
    (notify) => {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    () => route,
  )
