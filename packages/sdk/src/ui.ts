import type { KslopClient, KslopState, SaveCopy } from './client'

type Client = Pick<
  KslopClient<unknown>,
  'state' | 'subscribe' | 'conflict' | 'resolveConflict' | 'keepLocal' | 'openConflict' | 'openSignIn' | 'signOut'
>

export interface BadgeOptions {
  /** The colour of the main button. */
  accent?: string
  /** Shows the picture or icon alone, as it always does on a phone held upright. */
  compact?: boolean
  /** Which edge of the badge its menu lines up with. */
  align?: 'left' | 'right'
}

const alone = (badge: string) => `
${badge} { width: 44px; padding: 0; justify-content: center; }
${badge} .name { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }`

const CSS = `
:host { all: initial; --accent: #eceff1; font: 500 14px/1.4 Archivo, system-ui, sans-serif; color: #eceff1; -webkit-font-smoothing: antialiased; }
:host([hidden]) { display: none; }
:host([popover]) { position: fixed; inset: auto max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) auto; width: min(420px, 100vw - 32px); overflow: visible; }
* { box-sizing: border-box; margin: 0; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.badge { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 14px 0 8px; background: #14171aeb; border: 1px solid #ffffff24; border-radius: 6px; font-weight: 600; white-space: nowrap; }
${alone('.badge.compact')}
@media (max-width: 480px) { ${alone('.badge')} }
.face { position: relative; flex: none; width: 28px; height: 28px; }
.face > :first-child { display: grid; place-items: center; width: 100%; height: 100%; border-radius: 4px; background: #2a2f34; object-fit: cover; font-weight: 700; font-size: 13px; }
.face > .anyone { background: radial-gradient(circle at 50% 37%, #c3cad0 5px, #0000 5.5px), radial-gradient(circle at 50% 100%, #c3cad0 10px, #0000 10.5px), #2a2f34; }
.led { position: absolute; right: -3px; bottom: -3px; width: 11px; height: 11px; border-radius: 50%; background: #8b949c; border: 2px solid #14171a; }
.led[data-status=synced] { background: #57d68d; }
.led[data-status=syncing] { background: #57d68d; animation: pulse 1s ease-in-out infinite alternate; }
.led[data-status=conflict], .led[data-status=offline], .led[data-status=too-large], .led[data-status=newer] { background: #f2b544; }
@keyframes pulse { to { opacity: .35; } }
.panel { background: #14171a; border: 1px solid #ffffff24; border-radius: 8px; box-shadow: 0 1px 0 #ffffff14 inset, 0 18px 48px #000a; }
.wrap { position: relative; display: inline-block; }
.menu { position: absolute; top: calc(100% + 8px); left: 0; width: min(300px, 100vw - 32px); padding: 16px; z-index: 1; }
.menu.right { left: auto; right: 0; }
.menu p { color: #a9b1b8; margin-bottom: 14px; }
.menu strong { display: block; font-weight: 600; margin-bottom: 2px; }
.key { display: block; width: 100%; min-height: 44px; padding: 10px 14px; border-radius: 5px; background: #23282d; border: 1px solid #ffffff1f; font-weight: 600; text-align: center; }
.key + .key { margin-top: 8px; }
.key.main { background: var(--accent); border-color: transparent; color: #0b0d0f; }
@media (hover: hover) { .key:hover { filter: brightness(1.12); } .key.main:hover { filter: brightness(1.06); } }
.key:active { transform: translateY(1px); }
.dialog { padding: 20px; }
.dialog h2 { font-size: 18px; line-height: 1.25; font-weight: 650; }
.dialog > p { color: #a9b1b8; margin: 6px 0 16px; }
.copies { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.copy { display: flex; flex-direction: column; padding: 14px; background: #1b1f23; border: 1px solid #ffffff17; border-radius: 6px; }
.copy h3 { font-size: 13px; font-weight: 500; color: #a9b1b8; }
.copy b { font-size: 15px; font-weight: 650; margin: 2px 0 6px; overflow-wrap: anywhere; }
.copy small { font-size: 13px; color: #a9b1b8; font-variant-numeric: tabular-nums; margin-bottom: 14px; }
.copy .key { margin-top: auto; padding-inline: 4px; white-space: nowrap; }
@media (max-width: 440px) { .dialog { padding: 16px; } .copy { padding: 12px 10px 10px; } }
.dialog .later { margin-top: 8px; background: none; }
.panel { animation: rise .18s cubic-bezier(.2, .8, .2, 1); }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } }
@media (prefers-reduced-motion: reduce) { .panel, .led { animation: none !important; } }
`

/** Builds an element. Text goes in as text, so a player's name can never become markup. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

/** What a game listens for on the whole page. Some cancel every touch that is not on a button of their own. */
const INPUT = ['keydown', 'keyup', 'pointerdown', 'touchstart', 'touchmove', 'touchend', 'click'] as const

/** A shadow root the game's styles cannot reach, and whose keys and touches the game does not hear. */
function shell(accent?: string): { host: HTMLElement; root: ShadowRoot } {
  const host = el('div')
  if (accent) host.style.setProperty('--accent', accent)
  for (const type of INPUT) host.addEventListener(type, (event) => event.stopPropagation(), { passive: true })
  const root = host.attachShadow({ mode: 'open' })
  root.append(el('style', { textContent: CSS }))
  return { host, root }
}

const STATUS: Record<KslopState['status'], [title: string, detail: string]> = {
  guest: ['Playing as a guest', 'Your save stays on this device. Sign in to keep it in the cloud and carry on anywhere.'],
  syncing: ['Saving to the cloud', 'Your save is on this device too.'],
  synced: ['Saved to the cloud', 'Sign in on another device to carry on from here.'],
  offline: ['Cloud out of reach', 'Your save is safe on this device and goes up when the connection is back.'],
  conflict: ['Choose a save', 'Cloud sync is paused until you choose what to keep.'],
  'too-large': ['Save too big for the cloud', 'It is safe on this device, but only up to 256 KB can go up.'],
  newer: ['Newer save in the cloud', 'It was made by a newer version of this game. Reload the page to get it.'],
}

export function mountAccountBadge(
  client: Client,
  container: HTMLElement,
  { accent, compact = false, align = 'left' }: BadgeOptions = {},
): () => void {
  const { host, root } = shell(accent)
  const face = el('span', { className: 'face' })
  const led = el('i', { className: 'led' })
  const name = el('span', { className: 'name' })
  const badge = el('button', { className: `badge${compact ? ' compact' : ''}`, type: 'button' }, face, name)
  const wrap = el('div', { className: 'wrap' }, badge)
  let menu: HTMLElement | undefined
  badge.setAttribute('aria-haspopup', 'true')
  face.setAttribute('aria-hidden', 'true')
  root.append(wrap)

  const key = (label: string, action: () => void, main = false) =>
    el('button', { className: main ? 'key main' : 'key', type: 'button', textContent: label, onclick: action })

  function close() {
    menu?.remove()
    menu = undefined
    badge.setAttribute('aria-expanded', 'false')
  }

  function open() {
    menu?.remove()
    const { status, user } = client.state
    const [title, detail] = STATUS[status]
    menu = el('div', { className: `menu panel ${align}` }, el('strong', { textContent: title }), el('p', { textContent: detail }))
    if (status === 'conflict') {
      menu.append(
        key(
          'Choose a save',
          () => {
            close()
            client.openConflict()
          },
          true,
        ),
      )
    }
    if (user) {
      menu.append(
        key('Sign out', async () => {
          if (await client.signOut()) close()
          else if (menu && client.state.user === user) {
            const message = menu.querySelector('p')!
            message.setAttribute('role', 'alert')
            message.textContent = 'Could not confirm sign-out. Try again.'
          }
        }),
      )
    } else menu.append(key('Sign in with Google', () => client.openSignIn(), true))
    badge.setAttribute('aria-expanded', 'true')
    wrap.append(menu)
  }

  function draw() {
    const { status, user } = client.state
    // With no answer from the API there is nothing to sign in to.
    host.hidden = !user && status === 'offline'
    const picture = user?.avatarUrl
      ? el('img', { src: user.avatarUrl, alt: '', referrerPolicy: 'no-referrer' })
      : user
        ? el('span', { textContent: user.name.slice(0, 1).toUpperCase() })
        : el('span', { className: 'anyone' })
    led.dataset.status = status
    face.replaceChildren(picture, led)
    name.textContent = user ? user.name : 'Sign in'
    badge.title = STATUS[status][0]
    if (menu) open()
  }

  badge.onclick = () => (menu ? close() : open())
  host.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu) return
    close()
    badge.focus()
  })
  const onOutside = (event: Event) => {
    if (event.target !== host) close()
  }
  addEventListener('pointerdown', onOutside)
  const unsubscribe = client.subscribe(draw)
  draw()
  container.append(host)
  return () => {
    unsubscribe()
    removeEventListener('pointerdown', onOutside)
    host.remove()
  }
}

const size = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : `${Math.round(bytes / 102.4) / 10} KB`)
const when = (time: number | null) =>
  time === null
    ? 'Time unknown'
    : new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export interface ConflictDialog {
  focus(): void
  close(): void
}

/** Asks which copy to keep, over the game but without stopping it. It takes focus only when `focus` is called. */
export function showConflict(client: Client): ConflictDialog {
  const { host, root } = shell()
  const { cloud, local, otherAccount, combines } = client.conflict()!

  const copy = (title: string, { detail, savedAt, bytes }: SaveCopy, label: string, choice: 'cloud' | 'local') =>
    el(
      'div',
      { className: 'copy' },
      el('h3', { textContent: title }),
      el('b', { textContent: detail ?? size(bytes) }),
      el('small', { textContent: when(savedAt) }),
      combines && choice === 'cloud'
        ? ''
        : el('button', { className: 'key', type: 'button', textContent: label, onclick: () => void client.resolveConflict(choice) }),
    )

  const upload = combines && cloud ? 'Combine saves' : otherAccount ? 'Import save' : 'Upload local save'
  const dialog = el(
    'section',
    { className: 'dialog panel' },
    el('h2', { textContent: 'Which save do you want to keep?' }),
    el('p', {
      textContent: otherAccount
        ? `This device’s save belongs to another account. Import it into ${client.state.user!.name} or keep it separate.`
        : 'This device and the cloud have moved apart. Neither one changes until you choose.',
    }),
    el(
      'div',
      { className: 'copies' },
      cloud ? copy('Cloud', cloud, 'Keep cloud save', 'cloud') : el('div', { className: 'copy', textContent: 'No cloud save yet' }),
      copy('This device', local, upload, 'local'),
    ),
    el('button', {
      className: 'key later',
      type: 'button',
      textContent: otherAccount ? 'Keep separate' : 'Keep local and decide later',
      onclick: () => client.keepLocal(),
    }),
  )
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-label', 'Which save do you want to keep?')
  dialog.setAttribute('aria-live', 'polite')
  host.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') client.keepLocal()
  })
  root.append(dialog)
  document.body.append(host)
  // The top layer keeps it above a fullscreen game.
  host.popover = 'manual'
  host.showPopover()

  let before: Element | null = null
  return {
    focus() {
      before ??= document.activeElement
      root.querySelector('button')!.focus()
    },
    close() {
      const focused = document.activeElement === host
      host.remove()
      if (focused && before instanceof HTMLElement) before.focus()
    },
  }
}
