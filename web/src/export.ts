import type { Json } from 'kslop/contract'
import { fetchSave, refresh } from './account'
import type { Game } from './catalog'
import type { Standing } from './standing'

export type Side = 'cloud' | 'device'

/** The save itself as readable JSON, the same shape the game keeps. */
export async function readSave(game: Game, { device }: Standing, side: Side): Promise<string> {
  const save: Json = side === 'cloud' ? (await fetchSave(game.id)).payload : JSON.parse(device!.text)
  return JSON.stringify(save, null, 2)
}

/** Downloads the cloud save, or this device's when that is the only one. */
export async function exportSave(game: Game, standing: Standing, side: Side = standing.cloud ? 'cloud' : 'device'): Promise<void> {
  // If the API has gone, the top bar changes to say so.
  const text = await readSave(game, standing, side).catch(refresh)
  if (!text) return
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${game.id}-${side}-save.json`
  link.click()
  URL.revokeObjectURL(url)
}
