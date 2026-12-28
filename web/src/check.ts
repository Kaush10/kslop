import type { GameId } from 'kslop/contract'
import { FUHDEV_KEYS, isRecord, isRideSlot, isRoute } from 'kslop/progress'
import type { Game } from './catalog'
import { type DeviceSave, parsedDeviceSave } from './standing'

/** Wirt Dash syncs these in this order, each a table by track. */
const WIRT_RECORDS = ['best', 'trials', 'tapes', 'scores', 'splits', 'sections'] as const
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

const fieldsOf = (device: DeviceSave) => parsedDeviceSave(device) ?? (JSON.parse(device.text) as Fields)
const hasSettings = (id: GameId) => id === 'nightline-90' || id === 'wirt-dash'

/** Puts a save over the one here. Settings that the new one does not carry stay, and so does the ghost of the same best run. */
export function onto(game: Game, save: Fields, device: DeviceSave | null): Fields {
  if (!device || !hasSettings(game.id)) return save
  const here = fieldsOf(device)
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

function wirtRecords(save: Fields): string | null {
  const records: Record<string, unknown> = {}
  let any = false
  for (const key of WIRT_RECORDS) {
    const values = save[key]
    if (values && typeof values === 'object') {
      const keys = Object.keys(values)
      if (!keys.length) continue
      let sorted = true
      for (let i = 1; i < keys.length; i++) {
        if (Number(keys[i - 1]) > Number(keys[i])) {
          sorted = false
          break
        }
      }
      if (sorted) {
        records[key] = values
      } else {
        keys.sort((a, b) => Number(a) - Number(b))
        const ordered: Record<string, unknown> = {}
        const rec = values as Record<string, unknown>
        for (const k of keys) ordered[k] = rec[k]
        records[key] = ordered
      }
      any = true
    }
  }
  if (typeof save.legacyTrack === 'number' && save.legacyTrack > 1) {
    records.legacyTrack = save.legacyTrack
    any = true
  }
  return any ? JSON.stringify(records) : null
}

/** A NIGHTLINE 90 ghost stays on its device. On its own it can be larger than the cloud takes. */
export function withoutGhost(save: Fields, text?: string): string {
  if (!isRecord(save.best) || !('replay' in save.best)) return text ?? JSON.stringify(save)
  const { replay: _, ...best } = save.best
  return JSON.stringify({ ...save, best })
}

/** What the game itself would upload from this device, as the same text, or null when there is no progress to send. */
export function cloudText(game: Game, device: DeviceSave): string | null {
  const { text } = device
  if (!hasSettings(game.id)) return text
  const cached = cloudCache.get(game.id)
  if (cached?.text === text) return cached.cloud
  const save = fieldsOf(device)
  let cloud: string | null
  if (game.id === 'wirt-dash') {
    cloud = wirtRecords(save)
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
