import type { GameId } from 'kslop/contract'

/** Read by the build as well as the page, so it holds nothing but text. */
export const BLURBS: Record<GameId, { name: string; line: string }> = {
  'nightline-90': {
    // A no-break space keeps the number with the name.
    name: 'NIGHTLINE\u00a090',
    line: 'Drive I-90 into Chicago at night, in the rain. The closer you pass other cars, the more you earn.',
  },
  cyberworlds: {
    name: 'Cyberworlds',
    line: 'Fly a small body of pearl and foil through seven far-away worlds, and wake the machine each one left standing.',
  },
  fuhdev: {
    name: 'Fuh You Dev Tycoon',
    line: 'Four kids, one 22 Illini, zero indoor voices. Get loud enough to make Dev look up from his phone.',
  },
  'wirt-dash': {
    name: 'Wirt Dash',
    line: 'Sprint across the rooftops and keep the speed you earn. One clean jump turns a run into a full Rush.',
  },
}

export interface Page {
  /** Below the site's base path. */
  path: string
  title: string
  description: string
  image: string
}

export const PAGES: Page[] = /* @__PURE__ */ (() => [
  {
    path: '',
    title: 'kslop',
    description: 'Games that run in your browser. Sign in to carry your saves between devices.',
    image: 'art/nightline-90-hero-1200.webp',
  },
  ...Object.entries(BLURBS).map(([id, { name, line }]) => ({
    path: `games/${id}/`,
    title: `${name} on kslop`,
    description: line,
    image: `art/${id}-hero-1200.webp`,
  })),
  {
    path: 'saves/',
    title: 'Saves on kslop',
    description: 'See, export and delete the saves for every game on kslop.',
    image: 'art/cyberworlds-hero-1200.webp',
  },
  {
    path: 'support/',
    title: 'Support kslop',
    description: 'Back the games on Patreon, or bring bugs, ideas and best runs to Discord.',
    image: 'art/wirt-dash-hero-1200.webp',
  },
])()
