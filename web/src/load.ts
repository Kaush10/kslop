import type { Route } from './router'

/** Pages that load apart from the Library, each with everything only it uses. Undefined until they are here. */
export let Saves: typeof import('./Saves').Saves | undefined
export let GameView: typeof import('./GameView').GameView | undefined

/** Fetches what a page still needs, or returns undefined when it can be shown right away. */
export function load(view: Route['view']): Promise<void> | undefined {
  if (view === 'saves' && !Saves) return import('./Saves').then((page) => void ({ Saves } = page))
  if (view === 'game' && !GameView) return import('./GameView').then((page) => void ({ GameView } = page))
}
