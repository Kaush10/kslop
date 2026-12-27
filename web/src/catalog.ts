import { GAME_IDS, type GameId, type PlaySummary } from 'kslop/contract'
import { FUHDEV_KEYS, PROGRESS } from 'kslop/progress'
import cyberworldsLogo from './logos/cyberworlds.svg'
import fuhdevLogo from './logos/fuhdev.svg'
import nightlineLogo from './logos/nightline-90.svg'
import wirtDashLogo from './logos/wirt-dash.svg'
import { BLURBS } from './pages'

export interface Game {
  id: GameId
  name: string
  url: string
  line: string
  logo: { src: string; width: number; height: number }
  /** The colour of the game's own start button. */
  accent: string
  /** The darkest colour in its art, for the shade behind the words. */
  shade: string
  /** What to keep in view as the hero crops, as a CSS object-position. */
  focus: string
  /** The same for a tablet held upright, where the words are beside the subject instead of under it. */
  tabletFocus?: string
  /** Why the game cannot be played right now. */
  locked?: string
  /** Where the game keeps its save in this browser, and how to read progress out of it. Several keys make one save. */
  saveKey: string | string[]
  progress(save: Record<string, unknown>): PlaySummary | null
  /** The version the game writes today, for a save the SDK has not labelled. Never ahead of the game's own. */
  schemaVersion: number
  /** Names a field that belongs to the device. It is never uploaded, and a cloud save leaves it alone. */
  isSetting?(field: string): boolean
}

/** Wirt Dash syncs these in this order, each a table by track. */
export const WIRT_RECORDS = ['best', 'trials', 'tapes', 'scores', 'splits', 'sections']

const NIGHTLINE_SETTINGS = ['quality', 'native4K', 'camera', 'volume', 'music', 'metric', 'autoGas', 'track']

const games: Record<GameId, Omit<Game, 'id' | 'url' | 'name' | 'line' | 'progress'>> = {
  'nightline-90': {
    logo: { src: nightlineLogo, width: 462, height: 64 },
    accent: '#ff5fa2',
    shade: '#07090c',
    focus: '62% 42%',
    tabletFocus: '34% 42%',
    saveKey: 'nightline90',
    schemaVersion: 2,
    isSetting: (field) => NIGHTLINE_SETTINGS.includes(field),
  },
  cyberworlds: {
    locked: 'Rebuilding in UE5',
    logo: { src: cyberworldsLogo, width: 400, height: 62 },
    accent: '#f3d9a4',
    shade: '#101d21',
    focus: '62% 45%',
    saveKey: 'cyberworlds.journey',
    schemaVersion: 1,
  },
  fuhdev: {
    logo: { src: fuhdevLogo, width: 420, height: 262 },
    accent: '#ffd23c',
    shade: '#150c2c',
    focus: '74% 36%',
    saveKey: FUHDEV_KEYS,
    schemaVersion: 8,
  },
  'wirt-dash': {
    logo: { src: wirtDashLogo, width: 480, height: 276 },
    accent: '#46e4d4',
    shade: '#0a0826',
    focus: '80% 62%',
    saveKey: 'night-shift.set.3',
    schemaVersion: 3,
    isSetting: (field) => field !== 'legacyTrack' && !WIRT_RECORDS.includes(field),
  },
}

export const GAMES: Game[] = GAME_IDS.map((id) => ({ id, url: `https://kaushrajesh.com/${id}/`, ...BLURBS[id], ...games[id], progress: PROGRESS[id] }))

export const art = (id: GameId, name: string) => `${import.meta.env.BASE_URL}art/${id}-${name}.webp`
