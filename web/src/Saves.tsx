import { MAX_SAVE_BYTES, type User } from 'kslop/contract'
import { lazy, type RefObject, Suspense, useEffect, useRef, useState } from 'react'
import { type Account, deleteAccount, deleteSave, refresh, signInResult, signInUrl, signOut } from './account'
import { type Game, GAMES, art } from './catalog'
import { exportSave, readSave, type Side } from './export'
import { ago, size, type Standing, type Standings } from './standing'
import { Icon, Light, theme } from './ui'

const Preview = lazy(() => import('./Preview').then((module) => ({ default: module.Preview })))

export function Saves({ first, account, standings }: { first: Game | undefined; account: Account; standings: Standings }) {
  const [open, setOpen] = useState(() => first ?? GAMES.find(({ id }) => standings[id].cloud ?? standings[id].device) ?? GAMES[0]!)
  return (
    <main className="saves">
      <h1>Saves</h1>
      <AccountPanel key={account.user?.id} account={account} />
      <ul className="slots" data-group>
        {GAMES.map((game) => (
          <li key={game.id} style={theme(game)}>
            <button
              className="slot"
              type="button"
              aria-expanded={game === open}
              data-entry={game === open || undefined}
              data-first={game === open || undefined}
              onClick={() => setOpen(game)}
            >
              <img src={art(game.id, 'card')} width={720} height={405} alt="" decoding="async" />
              <strong>{game.name}</strong>
              <Light standing={standings[game.id]} />
            </button>
            {game === open && <Inspector key={account.user?.id} game={game} account={account} standing={standings[game.id]} />}
          </li>
        ))}
      </ul>
      <Suspense fallback={null}>
        <Preview />
      </Suspense>
    </main>
  )
}

const GoogleMark = () => (
  <svg className="icon" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
)

const ACCOUNT_TEXT: Record<Exclude<Account['status'], 'signed-in'>, [title: string, detail: string]> = {
  loading: ['Checking your account', 'Saves on this device show up either way.'],
  guest: ['Playing as a guest', 'Your saves stay in this browser. Sign in to keep them in the cloud and carry on anywhere.'],
  offline: ['Cloud saves are out of reach', 'Games still save on this device. Check your connection, then try again.'],
}

function AccountPanel({ account: { status, user } }: { account: Account }) {
  const [logoutFailed, setLogoutFailed] = useState(false)
  const [title, detail] = user && status === 'signed-in' ? [user.name, user.email] : ACCOUNT_TEXT[status as 'guest']
  return (
    <section className="account" data-group data-status={status} aria-label="Account">
      {user?.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <span aria-hidden="true">{user ? user.name.slice(0, 1) : '?'}</span>}
      <div>
        <h2>{title}</h2>
        <p>{detail}</p>
        {logoutFailed && <p className="notice" role="alert">Could not confirm sign-out. Try again.</p>}
        {status === 'guest' && signInResult && (
          <p className="notice" role="alert">
            {signInResult === 'cancelled' ? 'You left before finishing. Nothing has changed.' : 'Google sign-in did not finish. Try it again.'}
          </p>
        )}
      </div>
      <div className="keys">
        {status === 'guest' && (
          <>
            <a className="key google" href={signInUrl('google')}>
              <GoogleMark />
              Sign in with Google
            </a>
            {import.meta.env.VITE_MOCK_AUTH && (
              <a className="key" href={signInUrl('mock')}>
                Use a test account
              </a>
            )}
          </>
        )}
        {user && (
          <>
            <button className="key" type="button" onClick={() => void signOut(user.id).catch(() => setLogoutFailed(true))}>
              Sign out
            </button>
            <DeleteAccount user={user} />
          </>
        )}
        {status === 'offline' && (
          <button className="key" type="button" onClick={() => void refresh()}>
            Try again
          </button>
        )}
      </div>
    </section>
  )
}

function DeleteAccount({ user }: { user: User }) {
  const confirm = useRef<HTMLDialogElement>(null)
  const [status, setStatus] = useState<'ready' | 'pending' | 'failed'>('ready')
  const pending = status === 'pending'

  function remove() {
    setStatus('pending')
    void deleteAccount(user.id).catch(() => setStatus('failed'))
  }

  return (
    <>
      <button className="key danger" type="button" onClick={() => confirm.current!.showModal()}>
        Delete account
      </button>
      <dialog
        ref={confirm}
        className="confirm"
        aria-labelledby="delete-account-title"
        onCancel={(event) => pending && event.preventDefault()}
        onClose={() => setStatus('ready')}
      >
        <h2 id="delete-account-title">Permanent account deletion</h2>
        <p>
          Delete the kslop account for {user.email}? This erases your profile, all cloud saves and play stats,
          and signs you out everywhere. You can’t undo it.
        </p>
        <p>Local saves and play history stay in this browser. Your Google account stays intact.</p>
        {status === 'failed' && (
          <p className="notice" role="alert">Could not confirm deletion. Refresh to check your account before trying again.</p>
        )}
        <div className="keys">
          <button className="key" type="button" autoFocus disabled={pending} onClick={() => confirm.current!.close()}>
            Keep account
          </button>
          <button className="key danger" type="button" disabled={pending} onClick={remove}>
            {pending ? 'Deleting…' : 'Permanently delete account'}
          </button>
        </div>
      </dialog>
    </>
  )
}

/** 16 blocks, like a memory card. */
const Meter = ({ bytes }: { bytes: number }) => (
  <span className="meter" role="img" aria-label={`${size(bytes)} of ${size(MAX_SAVE_BYTES)} used`}>
    {Array.from({ length: 16 }, (_, block) => (
      <i key={block} data-used={bytes > (block * MAX_SAVE_BYTES) / 16 || undefined} />
    ))}
  </span>
)

function Inspector({ game, account, standing }: { game: Game; account: Account; standing: Standing }) {
  const { cloud, device } = standing
  const [picked, setPicked] = useState<Side>()
  const [text, setText] = useState<string>()
  const confirm = useRef<HTMLDialogElement>(null)
  const side = picked ?? (cloud ? 'cloud' : 'device')
  const save = side === 'cloud' ? cloud : device

  useEffect(() => {
    let current = true
    setText(undefined)
    if (save) {
      readSave(game, standing, side).then(
        (json) => current && setText(json),
        () => current && setText('This save could not be read. Check your connection, then open it again.'),
      )
    }
    return () => {
      current = false
    }
    // A save that has not changed is not fetched again.
  }, [game, side, cloud?.etag, device?.text])

  const empty =
    side === 'device'
      ? game.locked
        ? `There is no ${game.name} save in this browser.`
        : `Play ${game.name} in this browser and its save appears here.`
      : account.status === 'signed-in'
        ? 'Nothing here yet. The save goes up by itself once you play signed in.'
        : 'Sign in to see your cloud save.'

  return (
    <div className="inspector" data-group>
      <div className="sides" role="tablist" aria-label={`Copies of the ${game.name} save`}>
        <button type="button" role="tab" aria-selected={side === 'cloud'} onClick={() => setPicked('cloud')}>
          <span>Cloud</span>
          <strong>{cloud ? `Saved ${ago(cloud.updatedAt)}` : 'No save'}</strong>
          <Meter bytes={cloud?.bytes ?? 0} />
          <small>{cloud ? `${size(cloud.bytes)} of ${size(MAX_SAVE_BYTES)}, version ${cloud.schemaVersion}` : 'Empty'}</small>
        </button>
        <button type="button" role="tab" aria-selected={side === 'device'} onClick={() => setPicked('device')}>
          <span>This device</span>
          <strong>{device ? (device.progress?.label ?? 'Just started') : 'No save'}</strong>
          <Meter bytes={device?.bytes ?? 0} />
          <small>{device ? size(device.bytes) : 'Empty'}</small>
        </button>
      </div>
      <pre
        className="json"
        data-empty={!save || undefined}
        role="tabpanel"
        aria-label="Save contents"
        tabIndex={0}
        // In here the arrow keys scroll.
        onKeyDown={(event) => event.key.startsWith('Arrow') && event.stopPropagation()}
      >
        {save ? text : empty}
      </pre>
      <div className="keys">
        <button className="key" type="button" disabled={!save} onClick={() => void exportSave(game, standing, side)}>
          <Icon name="export" />
          Export JSON
        </button>
        <button className="key danger" type="button" disabled={!save} onClick={() => confirm.current!.showModal()}>
          <Icon name="delete" />
          {side === 'cloud' ? 'Delete cloud save' : 'Delete from this device'}
        </button>
      </div>
      <ConfirmDelete key={side} ref={confirm} account={account} game={game} side={side} hasOther={side === 'cloud' ? !!device : !!cloud} />
    </div>
  )
}

function ConfirmDelete({ ref, account, game, side, hasOther }: {
  ref: RefObject<HTMLDialogElement | null>
  account: Account
  game: Game
  side: Side
  hasOther: boolean
}) {
  const [failed, setFailed] = useState(false)
  const consequence = !hasOther
    ? 'This is the only copy, and it cannot be brought back. Export it first if you might want it.'
    : side === 'cloud'
      ? 'The copy on this device stays, and goes back up the next time you play signed in. Your account and play stats stay too.'
      : 'The cloud copy stays, and comes back the next time you play signed in.'

  async function remove() {
    try {
      if (side === 'cloud') await deleteSave(game.id, account.user!.id)
      else {
        for (const key of [game.saveKey].flat()) localStorage.removeItem(key)
        await refresh()
      }
      ref.current?.close()
    } catch {
      setFailed(true)
    }
  }

  return (
    <dialog ref={ref} className="confirm" aria-labelledby="confirm-title" onClose={() => setFailed(false)}>
      <h2 id="confirm-title">
        Delete the {game.name} save {side === 'cloud' ? 'from the cloud' : 'from this device'}?
      </h2>
      <p>{consequence}</p>
      {failed && (
        <p className="notice" role="alert">
          Could not confirm deletion. Check your connection and try again.
        </p>
      )}
      <div className="keys">
        <button className="key" type="button" autoFocus onClick={() => ref.current!.close()}>
          Keep it
        </button>
        <button className="key danger" type="button" onClick={() => void remove()}>
          Delete save
        </button>
      </div>
    </dialog>
  )
}

