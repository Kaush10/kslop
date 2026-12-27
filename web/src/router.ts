import type { GameId } from 'kslop/contract'
import { flushSync } from 'react-dom'
import { useSyncExternalStore } from 'react'
import { type Game, GAMES_BY_ID } from './catalog'
import { load } from './load'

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
export function parse({ pathname, hash }: Pick<URL, 'pathname' | 'hash'>): Route {
  const [first, second] = pathname.slice(BASE.length).split('/')
  if (first === 'saves') return { view: 'saves', game: GAMES_BY_ID[hash.slice(1) as GameId] }
  if (first === 'support') return { view: 'support' }
  const game = first === 'games' ? GAMES_BY_ID[second as GameId] : undefined
  return game ? { view: 'game', game } : { view: 'home' }
}

let route = parse(location)
const listeners = new Set<() => void>()

/** Counts moves, so that a page which took a while to load does not replace one chosen since. */
let moves = 0

async function show(to: Pick<URL, 'pathname' | 'hash'>, update?: () => void): Promise<void> {
  const move = ++moves
  const loading = load(parse(to).view)
  if (loading) {
    // The screen here stays until the next is ready to take its place.
    const loaded = await loading.then(
      () => true,
      () => false,
    )
    if (move !== moves) return
    if (!loaded) {
      // A release replaces the files an open tab knows of. The page itself, loaded again, names the new ones.
      update?.()
      return location.reload()
    }
  }
  const apply = () => {
    if (move !== moves) return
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
  if (path === location.pathname + location.hash) {
    moves++
    return
  }
  void show(new URL(path, location.href), () => history.pushState({ depth: depth() + 1 }, '', path))
}

export function back(): void {
  if (depth() > 0) history.back()
  else navigate(paths.home)
}

addEventListener('popstate', () => void show(location))

export const useRoute = () =>
  useSyncExternalStore(
    (notify) => {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    () => route,
  )
