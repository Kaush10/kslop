import { flushSync } from 'react-dom'
import { useSyncExternalStore } from 'react'
import { type Game, GAMES } from './catalog'
import { load } from './load'

export type Route =
  | { view: 'home' }
  | { view: 'game'; game: Game }
  /** With the game whose save to open first, if the link named one. */
  | { view: 'saves'; game: Game | undefined }
  | { view: 'support' }

export function media(query: string) {
  try {
    return matchMedia(query)
  } catch {
    return undefined
  }
}

const BASE = import.meta.env.BASE_URL
const reducedMotion = media('(prefers-reduced-motion: reduce)')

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
  if (first === 'saves') return { view: 'saves', game: GAMES.find(({ id }) => id === hash.slice(1)) }
  if (first === 'support') return { view: 'support' }
  const game = first === 'games' ? GAMES.find(({ id }) => id === second) : undefined
  return game ? { view: 'game', game } : { view: 'home' }
}

let route = parse(location)
const listeners = new Set<() => void>()

/** Counts moves, so that a page which took a while to load does not replace one chosen since. */
let moves = 0

/** Whether Back is under way: the address moves before the screen does, and the browser scrolls the page to where it was. */
export let leaving = false

/** A second turn can arrive before the transition has drawn the first game's links. */
export let finishTurn: (() => void) | undefined

async function show(to: Pick<URL, 'pathname' | 'hash'>, update?: () => void): Promise<void> {
  const move = ++moves
  const { view } = parse(to)
  const loading = load(view)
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
    finishTurn = undefined
    if (update) {
      update()
      // A link can supersede Back. Let the new page scroll to its own destination as it renders.
      leaving = false
      scrollTo(0, 0)
    }
    // A new fragment on the mounted Saves page needs to reveal its slot.
    if (route.view === 'saves' && view === 'saves') leaving = false
    route = parse(location)
    flushSync(() => listeners.forEach((notify) => notify()))
    leaving = false
  }
  if (!document.startViewTransition || reducedMotion?.matches) return apply()
  if (update && view === 'game' && route.view === 'game') finishTurn = apply
  // Moving on before one screen has faded in skips the rest of the fade, which the browser reports as a rejection.
  document.startViewTransition(apply).ready.catch(() => {})
}

const entry = () => history.state as { depth: number; from?: [group: string, index: number] } | null

/** How many screens deep this tab is, to know whether going back stays on the storefront. */
const depth = () => entry()?.depth ?? 0

/** Count only storefront links. A launch key can turn from a button into a link while the player is away. */
const linksIn = (group: string) => [...document.querySelectorAll<HTMLElement>(`[aria-label="${group}"] a[href^="${BASE}"]`)]

/** The link that led on from this screen the last time it was left, if it is still here. */
export function lastLink(): HTMLElement | undefined {
  const from = entry()?.from
  return from && linksIn(from[0])[from[1]]
}

// WebKit limits history writes to 100 in 10 seconds. Allow a burst of 20, then one every 150 ms.
const WRITE_INTERVAL = 150
let nextWrite = 0
let pendingSave: Game | undefined
let saveTimer: number | undefined

function writeSave() {
  if (!pendingSave) return
  clearTimeout(saveTimer)
  if (location.hash !== `#${pendingSave.id}`) {
    history.replaceState(history.state, '', paths.saveOf(pendingSave))
    nextWrite = Math.max(nextWrite, performance.now()) + WRITE_INTERVAL
  }
  pendingSave = undefined
}

/** A slot supersedes a pending link. During Back the address already belongs to the destination. */
export function selectSave(game: Game) {
  if (leaving) return
  moves++
  pendingSave = game
  const wait = nextWrite - performance.now() - 19 * WRITE_INTERVAL
  if (wait <= 0) return writeSave()
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(writeSave, wait)
}

export function navigate(path: string, link?: HTMLElement): void {
  writeSave()
  // On Saves, the way to the page itself is no reason to forget which save is open.
  if (path === location.pathname || path === location.pathname + location.hash) {
    if (!leaving) moves++
    return
  }
  // The top bar has no name, so Back from a page opened there does not return to it.
  const group = link?.closest('[data-group]')?.ariaLabel
  const from = group && [group, linksIn(group).indexOf(link!)]
  void show(new URL(path, location.href), () => {
    // Back after a keyboard turn returns to PLAY. Keep it in view in the saved scroll position.
    if (!link && route.view === 'game' && path !== paths.home) document.querySelector('[data-first]')?.scrollIntoView({ block: 'nearest' })
    if (!leaving) history.replaceState({ depth: depth(), from }, '')
    history.pushState({ depth: depth() + 1 }, '', path)
  })
}

export function back(): void {
  if (leaving) return
  writeSave()
  finishTurn?.()
  if (depth() > 0) {
    moves++
    leaving = true
    history.back()
  } else navigate(paths.home)
}

addEventListener('popstate', () => {
  pendingSave = undefined
  leaving = true
  void show(location)
})

export const useRoute = () =>
  useSyncExternalStore(
    (notify) => {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    () => route,
  )
