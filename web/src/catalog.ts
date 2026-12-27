import { GAME_IDS, type GameId, type PlaySummary } from 'kslop/contract'
import cyberworldsLogo from './logos/cyberworlds.svg'
import fuhdevLogo from './logos/fuhdev.svg'
import nightlineLogo from './logos/nightline-90.svg'
import wirtDashLogo from './logos/wirt-dash.svg'
import { BLURBS } from './pages'

export const DEVICES = ['Keyboard', 'Gamepad', 'Touch'] as const
export type Device = (typeof DEVICES)[number]

/** One action, and how each device does it. Keys that work together are separate caps. */
export interface Control {
  does: string
  Keyboard?: string[]
  Gamepad?: string[]
  Touch?: string
}

export interface Game {
  id: GameId
  name: string
  url: string
  line: string
  about: string
  logo: { src: string; width: number; height: number }
  /** The colour of the game's own start button. */
  accent: string
  /** The darkest colour in its art, for the shade behind the words. */
  shade: string
  /** What to keep in view as the hero crops, as a CSS object-position. */
  focus: string
  /** The same for a tablet held upright, where the words are beside the subject instead of under it. */
  tabletFocus?: string
  /** Captions, in order. The pictures are `<id>-1` to `<id>-4`. */
  shots: string[]
  /** Height of a screenshot 1600 wide. */
  shotHeight: number
  controls: Control[]
  /** Why the game cannot be played right now. */
  locked?: string
  /** Where the game keeps its save in this browser, and how to read progress out of it. Several keys make one save. */
  saveKey: string | string[]
  progress(save: Record<string, unknown>): PlaySummary | null
  /** The version the game writes today, for a save the SDK has not labelled. Never ahead of the game's own. */
  schemaVersion: number
  /** Whether a file holds one of this game's saves. */
  accepts(save: Record<string, unknown>): boolean
  /** Names a field that belongs to the device. It is never uploaded, and a cloud save leaves it alone. */
  isSetting?(field: string): boolean
}

/** Saves come from other programs, so nothing about their shape is certain. */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const outOf = (done: number, total: number, unit: string): PlaySummary | null =>
  done > 0 ? { label: `${done} of ${total} ${unit}`, progress: Math.min(1, done / total) } : null

/** Wirt Dash syncs these in this order, each a table by track. */
export const WIRT_RECORDS = ['best', 'trials', 'tapes', 'scores', 'splits', 'sections']

/** Three rides, and which of them is in use. */
const FUHDEV_KEYS = ['fuhdev.ride.v1', 'fuhdev.ride.v1.2', 'fuhdev.ride.v1.3', 'fuhdev.slot']

const NIGHTLINE_SETTINGS = ['quality', 'native4K', 'camera', 'volume', 'music', 'metric', 'autoGas', 'track']

const games: Record<GameId, Omit<Game, 'id' | 'url' | 'name' | 'line'>> = {
  'nightline-90': {
    about:
      'The road runs 40 km from Schaumburg past O’Hare, through the Loop, down Lake Shore Drive and back. Chain near misses, spend what they pay on twelve cars, and take on two timed challenges in each of the eight districts.',
    logo: { src: nightlineLogo, width: 462, height: 64 },
    accent: '#ff5fa2',
    shade: '#07090c',
    focus: '62% 42%',
    tabletFocus: '34% 42%',
    shots: [
      'Lake Shore Drive, with the towers of the Loop ahead',
      'The cables of the Calumet Skyway at night',
      'The cockpit view in heavy rain on the Jane Addams Tollway',
      'Entering the Loop between lit towers',
    ],
    shotHeight: 1000,
    controls: [
      { does: 'Steer', Keyboard: ['A', 'D'], Gamepad: ['Left stick'], Touch: 'Slide your left thumb' },
      { does: 'Gas and brake', Keyboard: ['W', 'S'], Gamepad: ['RT', 'LT'], Touch: 'Hold Gas or Brake' },
      { does: 'Boost', Keyboard: ['Shift'], Gamepad: ['A'], Touch: 'Slide up from Gas' },
      { does: 'Steady the car', Keyboard: ['Space'], Gamepad: ['B'] },
      { does: 'Flash slower cars', Keyboard: ['H'], Gamepad: ['X'], Touch: 'Lights' },
      { does: 'Change camera', Keyboard: ['C'], Gamepad: ['Y'], Touch: 'The view’s name' },
      { does: 'Photo mode', Keyboard: ['P'], Touch: 'Photo' },
      { does: 'Next track', Keyboard: ['N'], Gamepad: ['RB'], Touch: 'Skip' },
      { does: 'Pause', Keyboard: ['Esc'], Gamepad: ['Menu'], Touch: 'Pause' },
    ],
    saveKey: 'nightline90',
    schemaVersion: 2,
    accepts: ({ career, best }) => isRecord(career) || (isRecord(best) && typeof best.score === 'number'),
    isSetting: (field) => NIGHTLINE_SETTINGS.includes(field),
    progress({ career }) {
      const stars = isRecord(career) && isRecord(career.stars) ? Object.values(career.stars) : []
      return outOf(
        stars.reduce<number>((sum, won) => sum + (typeof won === 'number' ? won : 0), 0),
        48,
        'stars',
      )
    },
  },
  cyberworlds: {
    locked: 'Rebuilding in UE5',
    about:
      'Cyberworlds is being rebuilt in Unreal Engine 5, and stays locked until it is ready. These pictures are from the browser version. A save from that version can still be exported here.',
    logo: { src: cyberworldsLogo, width: 400, height: 62 },
    accent: '#f3d9a4',
    shade: '#101d21',
    focus: '62% 45%',
    shots: [
      'The Alabaster Zenith, hanging over a sea of cloud',
      'The Helios Forge, a dark sphere ringed with light',
      'The Crystalline Conduit, a mountain floating on still water',
      'The Quiet Continuum, lamps along the shore at dusk',
    ],
    shotHeight: 1000,
    controls: [],
    saveKey: 'cyberworlds.journey',
    schemaVersion: 1,
    accepts(save) {
      const worlds = Object.values(save)
      return worlds.length > 0 && worlds.every((world) => isRecord(world) && ('awakened' in world || 'act' in world))
    },
    progress: (save) => outOf(Object.values(save).filter((world) => isRecord(world) && world.awakened === true).length, 7, 'worlds'),
  },
  fuhdev: {
    about:
      'Yell on the beat, chain echoes off the back window and ride ten bus lines across Champaign-Urbana. Train the crew, beat a boss on every line, then settle it outside the Green Street McDonald’s.',
    logo: { src: fuhdevLogo, width: 420, height: 262 },
    accent: '#ffd23c',
    shade: '#150c2c',
    focus: '74% 36%',
    shots: [
      'Yelling down the aisle of the 22 Illini',
      'The bus from the side at sunset, with an echo reaching the back row',
      'The echo ring closing on Dev and his friends',
      'A hit lands in the fight outside McDonald’s',
    ],
    shotHeight: 1000,
    controls: [
      { does: 'Yell', Keyboard: ['Space'], Touch: 'Tap the bus' },
      { does: 'Mega yell', Keyboard: ['Hold Space'], Touch: 'Hold, let go on green' },
      { does: 'Change camera', Keyboard: ['1 to 5'], Touch: 'Camera name' },
      { does: 'Shop, crew and map', Keyboard: ['M'], Touch: 'Menu' },
      { does: 'Save a postcard', Keyboard: ['P'], Touch: 'Camera icon' },
      { does: 'Fight: move, jump, guard', Keyboard: ['A', 'D', 'W', 'S'], Gamepad: ['Stick', 'A', 'LB'], Touch: 'Thumb pad' },
      { does: 'Fight: jab and heavy', Keyboard: ['J', 'K'], Gamepad: ['X', 'Y'], Touch: 'Jab, Heavy' },
      { does: 'Fight: yell and tag', Keyboard: ['L', 'U'], Gamepad: ['B', 'RB'], Touch: 'Yell, Tag' },
      { does: 'Fight: super', Keyboard: ['Space'], Gamepad: ['RT'], Touch: 'Super' },
    ],
    saveKey: FUHDEV_KEYS,
    schemaVersion: 8,
    accepts({ 'fuhdev.slot': slot = 0, ...rides }) {
      const found = Object.entries(rides)
      return (
        [0, 1, 2].includes(slot as number) &&
        found.length > 0 &&
        found.every(([key, ride]) => FUHDEV_KEYS.includes(key) && isRecord(ride) && typeof ride.route === 'number')
      )
    },
    progress(save) {
      const ride = save[FUHDEV_KEYS[Number(save['fuhdev.slot'] ?? 0)]!]
      return isRecord(ride) && typeof ride.route === 'number' ? { label: `Line ${ride.route + 1} of 10`, progress: Math.min(1, ride.route / 10) } : null
    },
  },
  'wirt-dash': {
    about:
      'Leap off gold roof edges to build Rush, grind the rails and dive into spinning records to launch across the gaps. Each of the ten tracks has a time to beat, records to collect and a ghost to race.',
    logo: { src: wirtDashLogo, width: 480, height: 276 },
    accent: '#46e4d4',
    shade: '#0a0826',
    focus: '80% 62%',
    shots: [
      'Running the rooftops of After Hours at sunset',
      'Chasing the Gold time past the Ferris wheel in Freefall',
      'Dashing over the Gold ghost in Freefall',
      'Choosing a track',
    ],
    shotHeight: 900,
    controls: [
      { does: 'Run', Keyboard: ['←', '→'], Gamepad: ['Left stick'], Touch: 'Left thumb' },
      { does: 'Jump', Keyboard: ['Space'], Gamepad: ['A'], Touch: 'Jump' },
      { does: 'Dash', Keyboard: ['Shift'], Gamepad: ['X'], Touch: 'Dash' },
      { does: 'Restart', Keyboard: ['R'], Touch: 'In the pause menu' },
      { does: 'Mute', Keyboard: ['M'], Touch: 'Sound button' },
      { does: 'Full screen', Keyboard: ['F'], Touch: 'Full screen button' },
      { does: 'Pause', Keyboard: ['Esc'], Touch: 'Pause' },
    ],
    saveKey: 'night-shift.set.3',
    schemaVersion: 3,
    accepts(save) {
      const tables = WIRT_RECORDS.filter((name) => name in save).map((name) => save[name])
      return (
        (tables.length > 0 || typeof save.legacyTrack === 'number') &&
        tables.every((table) => isRecord(table) && Object.keys(table).every((track) => Number(track) > 0))
      )
    },
    isSetting: (field) => field !== 'legacyTrack' && !WIRT_RECORDS.includes(field),
    progress({ best, scores }) {
      let cleared = 0
      for (let id = 1; id <= 10; id++) {
        const time = isRecord(best) && best[id]
        const score = isRecord(scores) && scores[id]
        if ((typeof time === 'number' && time > 0) || (typeof score === 'number' && Number.isSafeInteger(score) && score >= 0)) cleared++
      }
      return outOf(cleared, 10, 'tracks')
    },
  },
}

export const GAMES: Game[] = GAME_IDS.map((id) => ({ id, url: `https://kaushrajesh.com/${id}/`, ...BLURBS[id], ...games[id] }))

export const art = (id: GameId, name: string) => `${import.meta.env.BASE_URL}art/${id}-${name}.webp`
