import type { AnchorHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from 'react'
import { type Game, art } from './catalog'
import { load } from './load'
import { navigate, parse } from './router'
import { noteLaunch, type Standing } from './standing'

const ICONS = {
  play: <path d="M6 3.6v12.8a.8.8 0 0 0 1.2.7l10.4-6.4a.8.8 0 0 0 0-1.4L7.2 2.9A.8.8 0 0 0 6 3.6Z" fill="currentColor" stroke="none" />,
  library: <path d="M3 4h6v5H3zM11 4h6v5h-6zM3 11h6v5H3zM11 11h6v5h-6z" />,
  saves: <path d="M4 3h9l3 3v11H4zM7 3v4h5V3M7 12h6M7 14.5h6" />,
  support: <path d="M10 16.5S3.5 12.7 3.5 8.1A3.5 3.5 0 0 1 10 6.2a3.5 3.5 0 0 1 6.5 1.9c0 4.6-6.5 8.4-6.5 8.4Z" />,
  export: <path d="M10 3v9M6.5 8.5 10 12l3.5-3.5M4 16.5h12" />,
  import: <path d="M10 12V3M6.5 6.5 10 3l3.5 3.5M4 16.5h12" />,
  locked: <path d="M4.5 9h11v7.5h-11zM7 9V6.5a3 3 0 0 1 6 0V9" />,
  delete: <path d="M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5l.7 11h7.6l.7-11M8.5 8.5v5M11.5 8.5v5" />,
}

export const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
    {ICONS[name]}
  </svg>
)

/** Sets the colours of everything inside to one game's. */
export const theme = ({ accent, shade, focus, tabletFocus = focus }: Game) =>
  ({ '--accent': accent, '--shade': shade, '--focus': focus, '--tablet-focus': tabletFocus }) as CSSProperties

/** A link to another screen of the storefront. */
export function Link({ to, onPointerDown, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      {...rest}
      href={to}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        load(parse(new URL(to, location.href)).view)?.catch(() => {})
      }}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate(to)
      }}
    />
  )
}

/** The start button. For a locked game it stays put, so the arrow keys work as they do everywhere else, and says why. */
export const Play = ({ game, children, ...rest }: { game: Game; children?: ReactNode } & HTMLAttributes<HTMLElement>) =>
  game.locked ? (
    <button className="key play locked" type="button" aria-disabled="true" aria-label={`${game.name} is locked. ${game.locked}`} {...rest}>
      <Icon name="locked" />
      {children && game.locked}
    </button>
  ) : (
    <a className="key play" aria-label={`Play ${game.name}`} {...rest} href={game.url} onClick={() => noteLaunch(game.id)}>
      <Icon name="play" />
      {children}
    </a>
  )

export const Logo = ({ game }: { game: Game }) => (
  <img className="logo" src={game.logo.src} width={game.logo.width} height={game.logo.height} alt={game.name} />
)

export const HERO_SIZES = '(max-width: 640px) 600px, max(100vw, 120vh)'

export const Hero = ({
  game,
  fetchPriority,
  decoding,
  ...rest
}: {
  game: Game
  className?: string
  fetchPriority?: 'high' | 'low' | 'auto'
  decoding?: 'sync' | 'async' | 'auto'
  onLoad?: () => void
}) => (
  <img
    {...rest}
    src={art(game.id, 'hero-1200')}
    srcSet={`${art(game.id, 'hero-1200')} 1200w, ${art(game.id, 'hero-2400')} 2400w`}
    // On desktop the art covers a tall box; on phones the stage is 54svh, so 1200w is already 1.5x+ screen density.
    sizes={HERO_SIZES}
    fetchPriority={fetchPriority ?? (rest.className === 'on' ? 'high' : 'low')}
    decoding={decoding ?? (rest.className === 'on' ? 'auto' : 'async')}
    style={theme(game)}
    alt=""
    draggable={false}
  />
)

export const Light = ({ standing: { light, status } }: { standing: Pick<Standing, 'light' | 'status'> }) => (
  <span className="light" data-light={light}>
    {status}
  </span>
)

export const Progress = ({ value }: { value: number }) => (
  <span className="progress">
    <span style={{ scale: `${value} 1` }} />
  </span>
)
