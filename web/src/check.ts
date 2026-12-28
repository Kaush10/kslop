import { type GameId, MAX_SAVE_BYTES, parseJson } from 'kslop/contract'
import { FUHDEV_KEYS, isRecord, isRideSlot, isRoute } from 'kslop/progress'
import { type Game, GAMES } from './catalog'
import { type DeviceSave, MAX_FILE_BYTES, size, WIRT_RECORDS, wirtRecords } from './standing'

const WIRT_RECORD_SET = new Set<string>(WIRT_RECORDS)
const NIGHTLINE_SETTINGS = new Set(['quality', 'native4K', 'camera', 'volume', 'music', 'metric', 'autoGas', 'track'])

export type Fields = Record<string, unknown>

/** The same save shape is required from a file or a cloud restore. */
const ACCEPTS: Record<GameId, (save: Fields) => boolean> = {
  'nightline-90': ({ career, best }) => isRecord(career) || (isRecord(best) && typeof best.score === 'number'),
  cyberworlds(save) {
    const worlds = Object.values(save)
    return worlds.length > 0 && worlds.every((world) => isRecord(world) && ('awakened' in world || 'act' in world))
  },
  fuhdev({ 'fuhdev.slot': slot = 0, ...rides }) {
    const found = Object.entries(rides)
    return (
      isRideSlot(slot) &&
      found.length > 0 &&
      found.every(([key, ride]) => FUHDEV_KEYS.includes(key) && isRecord(ride) && isRoute(ride.route))
    )
  },
  'wirt-dash'(save) {
    let any = false
    for (const name of WIRT_RECORDS) {
      if (!(name in save)) continue
      const table = save[name]
      if (!isRecord(table)) return false
      for (const track of Object.keys(table)) {
        if (!/^(?:[1-9]|10)$/.test(track)) return false
      }
      any = true
    }
    return any || typeof save.legacyTrack === 'number'
  },
}

export const accepts = (game: Game, save: unknown): save is Fields => isRecord(save) && ACCEPTS[game.id](save)

export function isSetting(id: GameId, field: string): boolean {
  if (id === 'nightline-90') return NIGHTLINE_SETTINGS.has(field)
  return id === 'wirt-dash' && field !== 'legacyTrack' && !WIRT_RECORD_SET.has(field)
}

const hasSettings = (id: GameId) => id === 'nightline-90' || id === 'wirt-dash'

/** Puts a save over the one here. Settings that the new one does not carry stay, and so does the ghost of the same best run. */
export function onto(game: Game, save: Fields, device: DeviceSave | null): Fields {
  if (!device || !hasSettings(game.id)) return save
  const here = device.save
  const settings = Object.entries(here).filter(([field]) => isSetting(game.id, field))
  const [ours, theirs] = [here.best, save.best] as ({ score?: number; replay?: unknown } | null | undefined)[]
  const keepReplay =
    game.id === 'nightline-90' && !!ours?.replay && !!theirs && !theirs.replay && typeof ours.score === 'number' && ours.score === theirs.score
  if (!settings.length && !keepReplay) return save
  const next = { ...Object.fromEntries(settings), ...save }
  if (keepReplay) next.best = { ...theirs, replay: ours!.replay }
  return next
}

const cloudCache = new Map<GameId, { text: string; cloud: string | null }>()

/** A NIGHTLINE 90 ghost stays on its device. On its own it can be larger than the cloud takes. */
export function withoutGhost(save: Fields, text?: string): string {
  if (!isRecord(save.best) || !('replay' in save.best)) return text ?? JSON.stringify(save)
  const { replay: _, ...best } = save.best
  return JSON.stringify({ ...save, best })
}

/** What the game itself would upload from this device, as the same text, or null when there is no progress to send. */
export function cloudText(game: Game, { text, save }: Pick<DeviceSave, 'text' | 'save'>): string | null {
  if (!hasSettings(game.id)) return text
  const cached = cloudCache.get(game.id)
  if (cached?.text === text) return cached.cloud
  let cloud: string | null
  if (game.id === 'wirt-dash') {
    const records = wirtRecords(save)
    cloud = records && JSON.stringify(records)
  } else {
    const clean: Record<string, unknown> = Object.create(null)
    for (const field in save) {
      if (!isSetting(game.id, field)) clean[field] = save[field]
    }
    cloud = withoutGhost(clean)
  }
  cloudCache.set(game.id, { text, cloud })
  return cloud
}

export const tooLarge = (what = 'file') => `This ${what} is too large. A save can be up to ${size(MAX_SAVE_BYTES)}.`
export const NOT_A_BUNDLE = 'This is not a file from Export all saves. A single game’s save goes in with Import JSON, under that game.'

/** Both pickers understand the same bundle, including older exports without a date. */
export async function readFile(file: File, single = false) {
  if (file.size > GAMES.length * MAX_FILE_BYTES) return tooLarge()
  let json: unknown
  try {
    json = parseJson(await file.arrayBuffer())
  } catch {
    if (single && file.size > MAX_FILE_BYTES) return tooLarge()
    return `This file could not be read as JSON. Choose one made with ${single ? 'Export JSON' : 'Export all saves'}.`
  }
  if (!isRecord(json) || !isRecord(json.saves)) {
    if (single && file.size > MAX_FILE_BYTES) return tooLarge()
    return { json, saves: null, exportedAt: null }
  }
  const { saves, exportedAt } = json
  if (exportedAt === undefined) return { saves, exportedAt: null }
  // Date.parse alone accepts partial dates and rolls impossible days into the next month.
  if (typeof exportedAt !== 'string') return NOT_A_BUNDLE
  const date = new Date(exportedAt)
  if (date.toJSON() !== exportedAt || date.getTime() < 0) return NOT_A_BUNDLE
  return { saves, exportedAt: date.getTime() }
}
