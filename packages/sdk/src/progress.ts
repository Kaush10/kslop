import type { GameId, PlaySummary } from './contract'

/** Saves come from other programs, so nothing about their shape is certain. */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const outOf = (done: number, total: number, unit: string): PlaySummary | null =>
  done > 0 ? { label: `${done} of ${total} ${unit}`, progress: Math.min(1, done / total) } : null

/** Three rides, and which of them is in use. */
export const FUHDEV_KEYS = ['fuhdev.ride.v1', 'fuhdev.ride.v1.2', 'fuhdev.ride.v1.3', 'fuhdev.slot']

/**
 * How far each game's own save has got. The storefront reads the saves on a device with these and the Worker the ones in
 * the cloud, so both say the same. The Worker's query picks the fields they need out of the larger saves.
 */
export const PROGRESS: Record<GameId, (save: Record<string, unknown>) => PlaySummary | null> = {
  'nightline-90'({ career }) {
    const stars = isRecord(career) && isRecord(career.stars) ? Object.values(career.stars) : []
    return outOf(
      stars.reduce<number>((sum, won) => sum + (typeof won === 'number' ? won : 0), 0),
      48,
      'stars',
    )
  },
  cyberworlds: (save) => outOf(Object.values(save).filter((world) => isRecord(world) && world.awakened === true).length, 7, 'worlds'),
  fuhdev(save) {
    const ride = save[FUHDEV_KEYS[Number(save['fuhdev.slot'] ?? 0)]!]
    return isRecord(ride) && typeof ride.route === 'number' ? { label: `Line ${ride.route + 1} of 10`, progress: Math.min(1, ride.route / 10) } : null
  },
  'wirt-dash'({ best, scores }) {
    let cleared = 0
    for (let id = 1; id <= 10; id++) {
      const time = isRecord(best) && best[id]
      const score = isRecord(scores) && scores[id]
      if ((typeof time === 'number' && time > 0) || (typeof score === 'number' && Number.isSafeInteger(score) && score >= 0)) cleared++
    }
    return outOf(cleared, 10, 'tracks')
  },
}
