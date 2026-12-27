import { MAX_SAVE_BYTES, type User } from 'kslop/contract'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { type Account, deleteAccount, deleteSave, refresh, signInResult, signInUrl, signOut } from './account'
import { type Game, GAMES, art } from './catalog'
import { exportAll, exportSave, preferred, readSave, savedGames, type Side } from './export'
import { usingKeyboard } from './focus'
import { ago, cloudText, size, type Standing, type Standings } from './standing'
import { type Backup, importBackup, readBackup, restoreCloud, uploadBody, uploadDevice } from './sync'
import { Icon, Light, theme } from './ui'

const Preview = lazy(() => import('./Preview').then((module) => ({ default: module.Preview })))

export function Saves({ first, account, standings }: { first: Game | undefined; account: Account; standings: Standings }) {
  const [open, setOpen] = useState(() => first ?? savedGames(standings)[0] ?? GAMES[0]!)
  return (
    <main className="saves">
      <Header standings={standings} />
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

interface Notice {
  text: string
  failed?: boolean
}

const Note = ({ notice }: { notice: Notice | undefined }) =>
  notice && (
    <p className={notice.failed ? 'notice' : 'done'} role={notice.failed ? 'alert' : 'status'}>
      {notice.text}
    </p>
  )

function Header({ standings }: { standings: Standings }) {
  const [notice, setNotice] = useState<Notice>()
  const games = savedGames(standings)

  async function download() {
    try {
      await exportAll(standings)
      const copies = games.map((game) => `${game.name} (${preferred(standings[game.id])})`)
      setNotice({ text: `Exported ${copies.join(', ')}.` })
    } catch {
      setNotice({ text: 'Could not read every save, so nothing was exported. Try again.', failed: true })
      await refresh()
    }
  }

  return (
    <header data-group>
      <h1>Saves</h1>
      <button className="key" type="button" disabled={!games.length} onClick={() => void download()}>
        <Icon name="export" />
        Export all saves
      </button>
      <Note notice={notice} />
    </header>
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

/** Something that cannot be taken back. `run` rejects when it could not be done. */
interface Question {
  title: string
  detail: string
  keep: string
  act: string
  failure: string
  run(): Promise<void>
}

function Confirm({ question: { title, detail, keep, act, failure, run }, onClose }: { question: Question; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => dialog.current!.showModal(), [])

  return (
    <dialog ref={dialog} className="confirm" aria-labelledby="confirm-title" onClose={onClose}>
      <h2 id="confirm-title">{title}</h2>
      <p>{detail}</p>
      {failed && (
        <p className="notice" role="alert">
          {failure}
        </p>
      )}
      <div className="keys">
        <button className="key" type="button" autoFocus onClick={() => dialog.current!.close()}>
          {keep}
        </button>
        <button
          className="key danger"
          type="button"
          onClick={() =>
            void run().then(
              () => dialog.current?.close(),
              () => setFailed(true),
            )
          }
        >
          {act}
        </button>
      </div>
    </dialog>
  )
}

const FOREVER = 'What is replaced cannot be brought back. Export it first if you might want it.'
const MOVED: Notice = { text: 'A save changed while you were choosing, so nothing was replaced. Look again, then choose.', failed: true }

const summary = ({ progress, bytes }: Pick<Backup, 'progress' | 'bytes'>) => `${progress?.label ?? 'Just started'}, ${size(bytes)}`

function Inspector({ game, account, standing }: { game: Game; account: Account; standing: Standing }) {
  const { cloud, device } = standing
  const { user } = account
  const [picked, setPicked] = useState<Side>()
  const [text, setText] = useState<string>()
  const [question, setQuestion] = useState<Question>()
  const [backup, setBackup] = useState<Backup>()
  const [notice, setNotice] = useState<Notice>()
  const file = useRef<HTMLInputElement>(null)
  const importKey = useRef<HTMLButtonElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const working = useRef<Promise<void>>(undefined)
  const side = picked ?? preferred(standing)
  const save = side === 'cloud' ? cloud : device
  const elsewhere = user && device?.owner && device.owner !== user.id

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

  useEffect(() => {
    // The key that was pressed can go once its work is done. The copy it changed is the place to carry on from.
    if (notice && !question && usingKeyboard && document.activeElement === document.body) {
      tabs.current!.querySelector<HTMLElement>('[aria-selected="true"]')!.focus()
    }
  }, [notice, question])

  const empty =
    side === 'device'
      ? game.locked
        ? `There is no ${game.name} save in this browser.`
        : `Play ${game.name} in this browser and its save appears here.`
      : account.status === 'signed-in'
        ? 'Nothing here yet. The save goes up by itself once you play signed in.'
        : 'Sign in to see your cloud save.'

  /** Asks first when something would be lost. */
  function start(next: Question, ask: boolean) {
    // A second click joins the first. On its own it would find the save just written and call it a change.
    const run = () =>
      (working.current ??= next.run().finally(() => {
        working.current = undefined
      }))
    setNotice(undefined)
    if (ask) setQuestion({ ...next, run })
    else void run().catch(() => setNotice({ text: next.failure, failed: true }))
  }

  function finish(replaced: boolean, where: Side, done: string) {
    if (!replaced) return setNotice(MOVED)
    setPicked(where)
    setBackup(undefined)
    setNotice({ text: done })
  }

  const replaceHere = {
    title: `Replace the ${game.name} save on this device?`,
    keep: 'Keep it',
    act: 'Replace save',
  }
  const lostHere = device && `takes the place of the one here: ${summary(device)}. ${elsewhere ? 'That one belongs to another account. ' : ''}${FOREVER}`

  const upload = () => {
    const body = uploadBody(game, device!)
    if (!body) return setNotice({ text: `This save is over ${size(MAX_SAVE_BYTES)}, so it can only stay on this device.`, failed: true })
    start(
      {
        title: cloud ? `Replace the ${game.name} cloud save?` : `Upload another account’s ${game.name} save?`,
        detail: [
          elsewhere && `The save on this device belongs to another account. Uploading makes it ${user!.name}’s.`,
          cloud && `This device’s save (${summary(device!)}) takes the place of the cloud one, saved ${ago(cloud.updatedAt)}. ${FOREVER}`,
        ]
          .filter(Boolean)
          .join(' '),
        keep: cloud ? 'Keep cloud save' : 'Keep separate',
        act: cloud ? 'Replace cloud save' : 'Upload save',
        failure: 'Could not upload the save. Check your connection and try again.',
        run: async () => finish(await uploadDevice(game, user!, body, standing), 'cloud', 'Uploaded to the cloud.'),
      },
      !!cloud || !!elsewhere,
    )
  }

  const restore = () =>
    start(
      {
        ...replaceHere,
        detail: `The cloud save, saved ${ago(cloud!.updatedAt)}, ${lostHere}`,
        failure: 'Could not restore the save. Check your connection and try again.',
        run: async () => finish(await restoreCloud(game, user!, standing), 'device', 'Restored to this device.'),
      },
      !!device,
    )

  const bringIn = () =>
    start(
      {
        ...replaceHere,
        detail: `The save in the file (${summary(backup!)}) ${lostHere}`,
        failure: 'Could not import the save. This browser may be out of space.',
        run: async () => finish(await importBackup(game, user, backup!, standing), 'device', 'Imported to this device.'),
      },
      !!device,
    )

  const remove = () => {
    const hasOther = side === 'cloud' ? device : cloud
    start(
      {
        title: `Delete the ${game.name} save ${side === 'cloud' ? 'from the cloud' : 'from this device'}?`,
        detail: !hasOther
          ? 'This is the only copy, and it cannot be brought back. Export it first if you might want it.'
          : side === 'cloud'
            ? 'The copy on this device stays, and goes back up the next time you play signed in. Your account and play stats stay too.'
            : 'The cloud copy stays, and comes back the next time you play signed in.',
        keep: 'Keep it',
        act: 'Delete save',
        failure: 'Could not confirm deletion. Check your connection and try again.',
        async run() {
          if (side === 'cloud') return deleteSave(game.id, user!.id)
          for (const key of [game.saveKey].flat()) localStorage.removeItem(key)
          await refresh()
        },
      },
      true,
    )
  }

  async function choose(chosen: File) {
    const read = await readBackup(game, chosen)
    const failed = typeof read === 'string'
    setBackup(failed ? undefined : read)
    setNotice(failed ? { text: read, failed } : undefined)
  }

  function cancelImport() {
    setBackup(undefined)
    setNotice(undefined)
    importKey.current!.focus()
  }

  const apart = user && !standing.verifiedCloudText
  const canUpload = apart && device && cloudText(game, device)
  const canRestore = apart && cloud

  return (
    <div className="inspector" data-group>
      <div className="sides" role="tablist" aria-label={`Copies of the ${game.name} save`} ref={tabs}>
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
      {backup ? (
        <section
          // Its own element, so that its key takes the focus when it replaces the sync controls.
          key="import"
          className="strip"
          aria-label="Save to import"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            // Otherwise Escape leaves the page.
            event.preventDefault()
            cancelImport()
          }}
        >
          <div>
            <strong>{summary(backup)}</strong>
            <p className="file">{backup.name}</p>
            <p>
              {device ? `Replaces the save on this device: ${summary(device)}.` : 'There is no save on this device yet.'}
              {cloud && ' The cloud save stays as it is.'}
            </p>
          </div>
          <div className="keys">
            <button className="key" type="button" onClick={cancelImport}>
              Cancel
            </button>
            <button className="key main" type="button" autoFocus onClick={bringIn}>
              Import save
            </button>
          </div>
        </section>
      ) : (
        (canUpload || canRestore) && (
          <section key="sync" className="strip" aria-label="Sync">
            <p>
              {!canRestore
                ? 'This save is only on this device.'
                : !canUpload
                  ? 'This save is only in the cloud.'
                  : 'The two copies are different.'}
            </p>
            <div className="keys">
              {canUpload && (
                <button className="key" type="button" onClick={upload}>
                  Upload to cloud
                </button>
              )}
              {canRestore && (
                <button className="key" type="button" onClick={restore}>
                  Restore from cloud
                </button>
              )}
            </div>
          </section>
        )
      )}
      <Note notice={notice} />
      <div className="keys">
        <button className="key" type="button" disabled={!save} onClick={() => void exportSave(game, standing, side)}>
          <Icon name="export" />
          Export JSON
        </button>
        <button className="key" type="button" ref={importKey} onClick={() => file.current!.click()}>
          <Icon name="import" />
          Import JSON
        </button>
        <button className="key danger" type="button" disabled={!save} onClick={remove}>
          <Icon name="delete" />
          {side === 'cloud' ? 'Delete cloud save' : 'Delete from this device'}
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        aria-label={`${game.name} save file`}
        hidden
        onChange={({ target }) => {
          const [chosen] = target.files!
          if (chosen) void choose(chosen)
          // Choosing the same file again counts as a change.
          target.value = ''
        }}
      />
      {question && <Confirm question={question} onClose={() => setQuestion(undefined)} />}
    </div>
  )
}
