import type { Route } from './router'

/** Pages that load apart from the Library, each with everything only it uses. Undefined until they are here. */
export let Saves: typeof import('./Saves').Saves | undefined
export let GameView: typeof import('./GameView').GameView | undefined
export let Support: typeof import('./Support').Support | undefined

/** Fetches what a page still needs, or returns undefined when it can be shown right away. */
export function load(view: Route['view']): Promise<void> | undefined {
  if (view === 'saves' && !Saves) return import('./Saves').then(({ Saves: page }) => void (Saves = page))
  if (view === 'game' && !GameView) return import('./GameView').then(({ GameView: page }) => void (GameView = page))
  if (view === 'support' && !Support) return import('./Support').then(({ Support: page }) => void (Support = page))
}
