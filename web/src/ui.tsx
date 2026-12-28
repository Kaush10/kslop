import type { AnchorHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from 'react'
import type { User } from 'kslop/contract'
import { type Game, art } from './catalog'
import { load } from './load'
import { navigate, parse } from './router'
import { ago, exact, noteLaunch, type Standing } from './standing'

const ICONS = {
  play: 'M6 3.6v12.8a.8.8 0 0 0 1.2.7l10.4-6.4a.8.8 0 0 0 0-1.4L7.2 2.9A.8.8 0 0 0 6 3.6Z',
  library: 'M3 4h6v5H3zM11 4h6v5h-6zM3 11h6v5H3zM11 11h6v5h-6z',
  saves: 'M4 3h9l3 3v11H4zM7 3v4h5V3M7 12h6M7 14.5h6',
  support: 'M10 16.5S3.5 12.7 3.5 8.1A3.5 3.5 0 0 1 10 6.2a3.5 3.5 0 0 1 6.5 1.9c0 4.6-6.5 8.4-6.5 8.4Z',
  locked: 'M4.5 9h11v7.5h-11zM7 9V6.5a3 3 0 0 1 6 0V9',
}

export const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
    <path d={ICONS[name]} fill={name === 'play' ? 'currentColor' : undefined} stroke={name === 'play' ? 'none' : undefined} />
  </svg>
)

export const Avatar = ({ user }: { user: User | null }) => user?.avatarUrl
  ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" />
  : <span aria-hidden="true">{user ? user.name.slice(0, 1) : '?'}</span>

/** Sets the colours of everything inside to one game's. */
export const theme = ({ accent, shade, focus, tabletFocus = focus }: Game) =>
  ({ '--accent': accent, '--shade': shade, '--focus': focus, '--tablet-focus': tabletFocus }) as CSSProperties

/** A link to another screen of the storefront. */
export function Link({ to, ...rest }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'onPointerDown'>) {
  return (
    <a
      {...rest}
      href={to}
      onPointerDown={(event) => {
        load(parse(event.currentTarget).view)?.catch(() => {})
      }}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate(to, event.currentTarget)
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
  <img className="logo" {...game.logo} alt={game.name} />
)

export const Hero = ({ game, active }: { game: Game; active: boolean }) => (
  <img
    className={active ? 'on' : ''}
    src={art(game.id, 'hero-1200')}
    srcSet={`${art(game.id, 'hero-1200')} 1200w, ${art(game.id, 'hero-2400')} 2400w`}
    // On desktop the art covers a tall box; on phones the stage is 54svh, so 1200w is already 1.5x+ screen density.
    sizes="(max-width: 640px) 600px, max(100vw, 120vh)"
    fetchPriority={active ? 'high' : 'low'}
    decoding={active ? 'auto' : 'async'}
    style={theme(game)}
    alt=""
    draggable={false}
  />
)

export const Light = ({ standing: { light, status } }: { standing: Pick<Standing, 'light'> & { status: ReactNode } }) => (
  <span className="light" data-light={light}>
    {status}
  </span>
)

/** How long ago something was, with the exact time for a mouse that rests on it. */
export const When = ({ time }: { time: number }) => (
  <time dateTime={new Date(time).toISOString()} title={exact(time)}>
    {ago(time)}
  </time>
)

export const Progress = ({ value }: { value: number }) => (
  <span className="progress">
    <span style={{ scale: `${value} 1` }} />
  </span>
)
