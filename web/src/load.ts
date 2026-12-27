import type { Route } from './router'

/** Pages that load apart from the Library, each with everything only it uses. Undefined until they are here. */
export let Saves: typeof import('./Saves').Saves | undefined
export let GameView: typeof import('./GameView').GameView | undefined

const pending = new Map<Route['view'], Promise<void>>()

const fetchOnce = (view: Route['view'], run: () => Promise<void>) => {
  let promise = pending.get(view)
  if (!promise) {
    promise = run().catch((error) => {
      pending.delete(view)
      throw error
    })
    pending.set(view, promise)
  }
  return promise
}

/** Fetches what a page still needs, or returns undefined when it can be shown right away. */
export function load(view: Route['view']): Promise<void> | undefined {
  if (view === 'saves' && !Saves) return fetchOnce(view, () => import('./Saves').then((page) => void ({ Saves } = page)))
  if (view === 'game' && !GameView) return fetchOnce(view, () => import('./GameView').then((page) => void ({ GameView } = page)))
}
