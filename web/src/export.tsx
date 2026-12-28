import { type Json, MAX_SAVE_BYTES } from 'kslop/contract'
import { refresh } from './account'
import { type Game, GAMES } from './catalog'
import { fetchSave } from './cloud'
import type { Standing, Standings } from './standing'

const ACTION_ICONS = {
  export: 'M10 3v9M6.5 8.5 10 12l3.5-3.5M4 16.5h12',
  import: 'M10 12V3M6.5 6.5 10 3l3.5 3.5M4 16.5h12',
  previous: 'm12 4.5-5.5 5.5 5.5 5.5',
  next: 'm8 4.5 5.5 5.5L8 15.5',
  delete: 'M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5l.7 11h7.6l.7-11M8.5 8.5v5M11.5 8.5v5',
}

export const ActionIcon = ({ name }: { name: keyof typeof ACTION_ICONS }) =>
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
    <path d={ACTION_ICONS[name]} />
  </svg>

export type Side = 'cloud' | 'device'

/** The cloud save, or this device's when that is the only one. */
export const preferred = ({ cloud }: Standing): Side => (cloud ? 'cloud' : 'device')

async function readPayload(game: Game, { device, cloud, verifiedCloudText }: Standing, side: Side): Promise<Json> {
  if (side === 'device') return JSON.parse(device!.text)
  return verifiedCloudText ? JSON.parse(verifiedCloudText) : (await fetchSave(game.id, cloud!.etag)).payload
}

/** Spaced-out JSON is several times the size of the save in it. Anything past this is not worth reading. */
export const MAX_FILE_BYTES = 16 * MAX_SAVE_BYTES

function pretty(value: unknown) {
  const text = JSON.stringify(value, null, 2)
  // A UTF-16 code unit costs at most three UTF-8 bytes. Measure only files that might need compact JSON.
  return text.length > MAX_FILE_BYTES / 3 && new Blob([text]).size > MAX_FILE_BYTES ? JSON.stringify(value) : text
}

/** The save itself as readable JSON, the same shape the game keeps. */
export const readSave = async (game: Game, standing: Standing, side: Side) => pretty(await readPayload(game, standing, side))

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

/** Whether there was a save to download. If the API has gone, the top bar changes to say so. */
export async function exportSave(game: Game, standing: Standing, side: Side = preferred(standing)): Promise<boolean> {
  const text = await readSave(game, standing, side).catch(refresh)
  if (text) download(`${game.id}-${side}-save.json`, text)
  return !!text
}

export const savedGames = (standings: Standings) => GAMES.filter(({ id }) => standings[id].cloud ?? standings[id].device)

/** Downloads one file with a save from every game that has one, which copy each is and when it was saved. All of them, or it fails. */
export async function exportAll(standings: Standings): Promise<void> {
  const saves = await Promise.all(
    savedGames(standings).map(async (game) => {
      const standing = standings[game.id]
      const source = preferred(standing)
      const savedAt = standing.cloud ? standing.cloud.updatedAt : standing.device!.savedAt
      return [game.id, { source, savedAt, save: await readPayload(game, standing, source) }]
    }),
  )
  const exportedAt = new Date().toISOString()
  download(`kslop-saves-${exportedAt.slice(0, 19).replaceAll(':', '-')}.json`, pretty({ exportedAt, saves: Object.fromEntries(saves) }))
}
