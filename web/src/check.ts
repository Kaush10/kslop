import type { GameId } from 'kslop/contract'
import { isRecord } from 'kslop/progress'
import type { Game } from './catalog'
import { type DeviceSave, parsedDeviceSave } from './standing'

const encoder = new TextEncoder()
const NON_ASCII = /[^\x00-\x7f]/
export const bytesOf = (text: string) => (NON_ASCII.test(text) ? encoder.encode(text).length : text.length)

/** Wirt Dash syncs these in this order, each a table by track. */
export const WIRT_RECORDS = ['best', 'trials', 'tapes', 'scores', 'splits', 'sections'] as const
const WIRT_RECORD_SET = new Set<string>(WIRT_RECORDS)
const NIGHTLINE_SETTINGS = new Set(['quality', 'native4K', 'camera', 'volume', 'music', 'metric', 'autoGas', 'track'])

/** Whether a field belongs to this device alone (never uploaded, preserved across cloud restores and imports). */
export function isSetting(id: GameId, field: string): boolean {
  if (id === 'nightline-90') return NIGHTLINE_SETTINGS.has(field)
  if (id === 'wirt-dash') return field !== 'legacyTrack' && !WIRT_RECORD_SET.has(field)
  return false
}

export const hasSettings = (id: GameId) => id === 'nightline-90' || id === 'wirt-dash'

const cloudCache = new Map<GameId, { text: string; cloud: string | null }>()

function wirtRecords(save: Record<string, unknown>): string | null {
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
export function withoutGhost(save: Record<string, unknown>): string {
  if (!isRecord(save.best) || !('replay' in save.best)) return JSON.stringify(save)
  const { replay: _, ...best } = save.best
  return JSON.stringify({ ...save, best })
}

/** What the game itself would upload from this device, as the same text, or null when there is no progress to send. */
export function cloudText(game: Game, device: DeviceSave): string | null {
  const { text } = device
  if (!hasSettings(game.id)) return text
  const cached = cloudCache.get(game.id)
  if (cached?.text === text) return cached.cloud
  const save = parsedDeviceSave(device) ?? (JSON.parse(text) as Record<string, unknown>)
  let cloud: string | null
  if (game.id === 'wirt-dash') {
    cloud = wirtRecords(save)
  } else {
    const clean: Record<string, unknown> = Object.create(null)
    for (const field in save) {
      if (NIGHTLINE_SETTINGS.has(field)) continue
      if (field === 'best' && isRecord(save.best) && 'replay' in save.best) {
        const { replay: _, ...best } = save.best
        clean.best = best
      } else {
        clean[field] = save[field]
      }
    }
    cloud = JSON.stringify(clean)
  }
  cloudCache.set(game.id, { text, cloud })
  return cloud
}
