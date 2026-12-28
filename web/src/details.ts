import type { GameId } from 'kslop/contract'

export const DEVICES = ['Keyboard', 'Gamepad', 'Touch'] as const
export type Device = (typeof DEVICES)[number]

/** One action, and how each device does it. Keys that work together are separate caps. */
export type Control = [action: string, keyboard: string[], gamepad?: string[] | null, touch?: string]

/** What only a game's own page shows, so that the Library does not wait for it. */
export interface Details {
  about: string
  /** Captions, in order. Picture names start at `<id>-1`. */
  shots: string[]
  /** Height of a screenshot 1600 wide. */
  shotHeight: number
  controls: Control[]
}

export const DETAILS: Record<GameId, Details> = {
  'nightline-90': {
    about:
      'The road runs 40 km from Schaumburg past O’Hare, through the Loop, down Lake Shore Drive and back. Chain near misses, spend what they pay on twelve cars, and take on two timed challenges in each of the eight districts.',
    shots: [
      'Lake Shore Drive, with the towers of the Loop ahead',
      'The cables of the Calumet Skyway at night',
      'The cockpit view in heavy rain on the Jane Addams Tollway',
      'Entering the Loop between lit towers',
    ],
    shotHeight: 1000,
    controls: [
      ['Steer', ['A', 'D'], ['Left stick'], 'Slide your left thumb'],
      ['Gas and brake', ['W', 'S'], ['RT', 'LT'], 'Hold Gas or Brake'],
      ['Boost', ['Shift'], ['A'], 'Slide up from Gas'],
      ['Steady the car', ['Space'], ['B']],
      ['Flash slower cars', ['H'], ['X'], 'Lights'],
      ['Change camera', ['C'], ['Y'], 'The view’s name'],
      ['Photo mode', ['P'], null, 'Photo'],
      ['Next track', ['N'], ['RB'], 'Skip'],
      ['Pause', ['Esc'], ['Menu'], 'Pause'],
    ],
  },
  cyberworlds: {
    about:
      'Cyberworlds is being rebuilt in Unreal Engine 5, and stays locked until it is ready. These pictures are from the browser version. A save from that version can still be exported here.',
    shots: [
      'The Alabaster Zenith, hanging over a sea of cloud',
      'The Helios Forge, a dark sphere ringed with light',
      'The Crystalline Conduit, a mountain floating on still water',
      'The Quiet Continuum, lamps along the shore at dusk',
    ],
    shotHeight: 1000,
    controls: [],
  },
  fuhdev: {
    about:
      'Yell on the beat, chain echoes off the back window and ride ten bus lines across Champaign-Urbana. Train the crew, beat a boss on every line, then settle it outside the Green Street McDonald’s.',
    shots: [
      'Yelling down the aisle of the 22 Illini',
      'The bus from the side at sunset, with an echo reaching the back row',
      'The echo ring closing on Dev and his friends',
      'A hit lands in the fight outside McDonald’s',
    ],
    shotHeight: 1000,
    controls: [
      ['Yell', ['Space'], null, 'Tap the bus'],
      ['Mega yell', ['Hold Space'], null, 'Hold, let go on green'],
      ['Change camera', ['1 to 5'], null, 'Camera name'],
      ['Shop, crew and map', ['M'], null, 'Menu'],
      ['Save a postcard', ['P'], null, 'Camera icon'],
      ['Fight: move, jump, guard', ['A', 'D', 'W', 'S'], ['Stick', 'A', 'LB'], 'Thumb pad'],
      ['Fight: jab and heavy', ['J', 'K'], ['X', 'Y'], 'Jab, Heavy'],
      ['Fight: yell and tag', ['L', 'U'], ['B', 'RB'], 'Yell, Tag'],
      ['Fight: super', ['Space'], ['RT'], 'Super'],
    ],
  },
  'wirt-dash': {
    about:
      'Leap off gold roof edges to build Rush, grind the rails and dive into spinning records to launch across the gaps. Each of the ten tracks has a time to beat, records to collect and a ghost to race.',
    shots: [
      'Running the rooftops of After Hours at sunset',
      'Chasing the Gold time past the Ferris wheel in Freefall',
      'Dashing over the Gold ghost in Freefall',
      'Choosing a track',
    ],
    shotHeight: 900,
    controls: [
      ['Run', ['←', '→'], ['Left stick'], 'Left thumb'],
      ['Jump', ['Space'], ['A'], 'Jump'],
      ['Dash', ['Shift'], ['X'], 'Dash'],
      ['Restart', ['R'], null, 'In the pause menu'],
      ['Mute', ['M'], null, 'Sound button'],
      ['Full screen', ['F'], null, 'Full screen button'],
      ['Pause', ['Esc'], null, 'Pause'],
    ],
  },
}
