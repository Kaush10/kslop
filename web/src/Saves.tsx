import { MAX_SAVE_BYTES, type User } from 'kslop/contract'
import { noteKey, writeDevice } from 'kslop/storage'
import { type KeyboardEvent, type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { type Account, refresh } from './account'
import { Activity } from './Activity'
import { type Game, GAMES, art } from './catalog'
import { cloudText } from './check'
import { deleteAccount, deleteSave, fetchSave, signInResult, signInUrl, signOut } from './cloud'
import { ActionIcon, preferred, readSave, savedGames, type Side, useExport, useExportAll } from './export'
import { focusOn, shortcut, usingKeyboard } from './focus'
import { against, FOREVER, Incoming, type Question, summary, versionOf } from './import-ui'
import google from './logos/google.svg'
import { leaving } from './router'
import { ago, bytesOf, exact, inBrief, noteName, size, type Standing, type Standings } from './standing'
import { importBackups, readBackup, restoreCloud, unchanged, uploadBody, uploadDevice } from './sync'
import { Light, theme, When } from './ui'

export function Saves({ first, account, standings }: { first: Game | undefined; account: Account; standings: Standings }) {
  const [open, setOpen] = useState(() => first ?? savedGames(standings)[0] ?? GAMES[0]!)
  const [named, setNamed] = useState(first)
  // Going back can name another game while this page is up.
  if (first !== named) {
    setNamed(first)
    if (first) setOpen(first)
  }
  const list = useRef<HTMLUListElement>(null)
  const [preview, setPreview] = useState<ReactNode>()

  useLayoutEffect(() => {
    // The link was to this save, which can be well below the top of the page.
    if (first && !leaving) list.current!.querySelector('.inspector')!.scrollIntoView({ block: 'nearest' })
  }, [first])

  useEffect(() => {
    // A missing demo must leave the real saves usable. Try it again on the next visit.
    void import('./Preview').then(({ Preview }) => setPreview(<Preview />), () => {})
  }, [])

  // Remount actions with their account. Only the initial check can hand focus to an equivalent control.
  const resume = useRef<string>(undefined)
  useLayoutEffect(() => {
    const key = resume.current
    resume.current = undefined
    if (document.activeElement !== document.body) return
    const target = key && document.querySelector<HTMLElement>(`[data-resume="${key}"]:not(:disabled)`)
    if (target) focusOn(target)
    else if (usingKeyboard || key) focusOn(list.current!.querySelector<HTMLElement>('[data-first]'))
  }, [account.status, account.user?.id])

  return (
    <main
      className="saves"
      onFocusCapture={({ target }) => {
        if (account.status === 'loading') resume.current = target.dataset.resume
      }}
      onBlurCapture={() => {
        resume.current = undefined
      }}
    >
      <Header key={`imports-${account.user?.id}`} user={account.user} standings={standings} />
      <AccountPanel key={account.user?.id} account={account} />
      <Activity standings={standings} onSaves />
      <ul className="slots" data-group data-panes ref={list}>
        {GAMES.map((game) => (
          <li key={game.id} style={theme(game)}>
            <button
              className="slot"
              type="button"
              aria-expanded={game === open}
              data-entry={game === open || undefined}
              data-first={game === open || undefined}
              onClick={() => setOpen(game)}
              // The copies are beside the slot on a wide screen and below it on a narrow one.
              onKeyDown={(event) => {
                if (event.key !== 'ArrowRight' || !shortcut(event.nativeEvent)) return
                event.preventDefault()
                flushSync(() => setOpen(game))
                focusOn(list.current!.querySelector<HTMLElement>('.inspector [data-entry]'))
              }}
            >
              <img src={art(game.id, 'card')} width={720} height={405} alt="" decoding="async" />
              <strong>{game.name}</strong>
              <Light standing={inBrief(standings[game.id])} />
            </button>
            {game === open && <Inspector key={account.user?.id} game={game} account={account} standings={standings} />}
          </li>
        ))}
      </ul>
      {preview}
    </main>
  )
}

interface Notice {
  text: string
  failed?: boolean
  /** It is about a file whose review has just closed. */
  reviewed?: boolean
}

const Note = ({ notice }: { notice: Notice | undefined }) =>
  notice && (
    <p className={notice.failed ? 'notice' : 'done'} role={notice.failed ? 'alert' : 'status'}>
      {notice.text}
    </p>
  )

function Header({ user, standings }: { user: User | null; standings: Standings }) {
  const { notice, setNotice, start, dialog, incoming, cancel, fileKey, finish } = useActions(async (file) => {
    const { readBundle, BundlePanel: Panel } = await import('./BundlePanel')
    const bundle = await readBundle(file)
    return typeof bundle === 'string' ? bundle : { bundle, Panel }
  })
  const games = savedGames(standings)

  const download = useExportAll(standings, (ok) => {
    if (ok) {
      const copies = games.map((game) => `${game.name} (${preferred(standings[game.id])})`)
      setNotice({ text: `Exported ${copies.join(', ')}.` })
    } else {
      setNotice({ text: 'Could not read every save, so nothing was exported. Try again.', failed: true })
    }
  })

  return (
    <>
      <header data-group>
        <h1>Saves</h1>
        <div className="keys">
          <button className="key" type="button" data-resume="export-all" disabled={!games.length} onClick={download}>
            <ActionIcon name="export" />
            Export all saves
          </button>
          {fileKey('File with every save', 'Import bundle')}
        </div>
        <Note notice={notice} />
      </header>
      {incoming && (
        <incoming.Panel
          bundle={incoming.bundle}
          user={user}
          standings={standings}
          onCancel={cancel}
          onImport={(question, ask, run, done) => start({ ...question, run: () => finish(run(), done) }, ask)}
        />
      )}
      {dialog}
    </>
  )
}

const ACCOUNT_TEXT: Record<Exclude<Account['status'], 'signed-in'>, [title: string, detail: string]> = {
  loading: ['Checking your account', 'Saves on this device show up either way.'],
  guest: ['Playing as a guest', 'Your saves stay in this browser. Sign in to keep them in the cloud and carry on anywhere.'],
  offline: ['Cloud saves are out of reach', 'Games still save on this device. Check your connection, then try again.'],
}

function AccountPanel({ account: { status, user } }: { account: Account }) {
  const [logoutFailed, setLogoutFailed] = useState(false)
  const signInIssue = signInResult()
  const [title, detail] = user && status === 'signed-in' ? [user.name, user.email] : ACCOUNT_TEXT[status as 'guest']
  return (
    <section className="account" data-group data-status={status} aria-label="Account">
      {user?.avatarUrl ? <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" /> : <span aria-hidden="true">{user ? user.name.slice(0, 1) : '?'}</span>}
      <div>
        <h2>{title}</h2>
        <p>{detail}</p>
        {logoutFailed && <p className="notice" role="alert">Could not confirm sign-out. Try again.</p>}
        {status === 'guest' && signInIssue && (
          <p className="notice" role="alert">
            {signInIssue === 'cancelled' ? 'You left before finishing. Nothing has changed.' : 'Google sign-in did not finish. Try it again.'}
          </p>
        )}
      </div>
      <div className="keys">
        {status === 'guest' && (
          <>
            <a className="key google" href={signInUrl('google')}>
              <img className="icon" src={google} alt="" />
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

/** For a box these keys scroll while it has the focus itself. A controller's arrows cannot scroll it, so they move on. */
const scrolls = (event: KeyboardEvent) =>
  event.isTrusted && event.target === event.currentTarget && /^(Arrow|Home|End)/.test(event.key) && event.stopPropagation()

// When the copies agree or one disappears, the entire comparison can go away.
const returnToCopy = (box: HTMLDivElement | null) => () => {
  if (usingKeyboard && box?.contains(document.activeElement)) focusOn(box.closest('.inspector')?.querySelector<HTMLElement>('[data-entry]'))
}

/** 16 blocks, like a memory card. */
const Meter = ({ bytes }: { bytes: number }) => (
  <span className="meter" role="img" aria-label={`${size(bytes)} of ${size(MAX_SAVE_BYTES)} used`}>
    {Array.from({ length: 16 }, (_, block) => (
      <i key={block} data-used={bytes > (block * MAX_SAVE_BYTES) / 16 || undefined} />
    ))}
  </span>
)

function Confirm({ question: { title, detail, keep, act, failure, run }, onClose }: { question: Question; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => dialog.current!.showModal(), [])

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

const MOVED: Notice = { text: 'A save changed while you were choosing, so nothing was replaced. Look again, then choose.', failed: true }

/** Runs what the player chose, and says how it went. `rest` is where the keyboard goes if the key it was on has gone. */
function useActions<T extends object>(read: (file: File) => Promise<T | string>, rest?: () => HTMLElement | null) {
  const importKey = useRef<HTMLButtonElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [incoming, setIncoming] = useState<T>()
  const [notice, setNotice] = useState<Notice>()
  const [question, setQuestion] = useState<Question & { id: number }>()
  const asked = useRef(0)
  // A new file owns its own work, even if the previous import is still refreshing the account.
  const selection = useRef<{ working?: Promise<void> }>({})

  useEffect(() => {
    // A delete that worked leaves no notice, but may have disabled its own key.
    if (!(notice || asked.current) || question || document.activeElement !== document.body) return
    if (usingKeyboard) focusOn(rest?.() ?? importKey.current)
    else if (notice?.reviewed) returnToFileKey()
  }, [notice, question])

  // Safari would otherwise ring it after a tap.
  const returnToFileKey = () => importKey.current?.focus({ focusVisible: usingKeyboard })

  /** Asks first when something would be lost. */
  function start(next: Question, ask: boolean) {
    // A second click joins the first. On its own it would find the save just written and call it a change.
    const selected = selection.current
    const run = () =>
      (selected.working ??= next.run().finally(() => {
        delete selected.working
      }))
    setNotice(undefined)
    if (ask) setQuestion({ ...next, run, id: ++asked.current })
    else void run().catch(() => {
      if (selected === selection.current) setNotice({ text: next.failure, failed: true })
    })
  }

  // A dialog says it has closed a moment after it has. By then the player may have asked again, and that question has to stay.
  const dialog = question && <Confirm key={question.id} question={question} onClose={() => setQuestion((current) => (current === question ? undefined : current))} />

  async function choose(chosen: File) {
    const selected = (selection.current = {})
    // Unmount the previous review, including any unchecked games.
    setIncoming(undefined)
    setNotice(undefined)
    const result = await read(chosen).catch(() => 'Could not open the file. Check your connection, refresh the page and try again.')
    if (selected !== selection.current) return
    if (typeof result === 'string') setNotice({ text: result, failed: true, reviewed: !!incoming })
    else setIncoming(result)
  }

  function cancel() {
    setIncoming(undefined)
    setNotice(undefined)
    returnToFileKey()
  }

  async function finish(replacement: Promise<boolean>, text: string, done?: () => void) {
    const selected = selection.current
    const replaced = await replacement
    if (selected !== selection.current) return
    if (!replaced) return setNotice(MOVED)
    done?.()
    setIncoming(undefined)
    setNotice({ text, reviewed: !!incoming })
  }

  const fileKey = (label: string, action: string) => (
    <>
      <button className="key" type="button" ref={importKey} data-resume={action} onClick={() => file.current!.click()}>
        <ActionIcon name="import" />
        {action}
      </button>
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        aria-label={label}
        hidden
        onChange={({ target }) => {
          const [chosen] = target.files!
          if (chosen) void choose(chosen)
          // Choosing the same file again counts as a change.
          target.value = ''
        }}
      />
    </>
  )
  return { notice, setNotice, start, dialog, incoming, cancel, fileKey, finish }
}

/** Which copy leads by `by`, and by how much. */
const lead = (by: number, how: (by: number) => string) => (by ? `${by > 0 ? 'This device is' : 'Cloud is'} ${how(Math.abs(by))}` : 'The same')

const longer = (ms: number) => {
  const minutes = ms / 60_000
  const [n, name] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [minutes / 60, 'hour'] : [minutes / 1440, 'day']
  const whole = Math.round(n)
  return whole ? `${whole} ${name}${whole === 1 ? '' : 's'} newer` : 'seconds newer'
}

/** How far apart two copies are, and on request every value in which they differ. Only what syncs is compared. */
function Comparison({ game, standing: { cloud, device }, children }: { game: Game; standing: Standing; children: ReactNode }) {
  const text = cloudText(game, device!)!
  const { etag, bytes, updatedAt, progress } = cloud!
  const { savedAt } = device!
  const here = bytesOf(text)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<ReactNode>()
  const toggle = useRef<HTMLButtonElement>(null)
  const onKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key.toLowerCase() !== 'c' || event.repeat || !shortcut(event) || document.querySelector('dialog[open]')) return
    event.preventDefault()
    // Before the table goes, or the focus in it would go too.
    focusOn(toggle.current, { preventScroll: true })
    flushSync(() => setOpen(!open))
    toggle.current!.closest('.strip')!.scrollIntoView({ block: 'nearest' })
  })
  useEffect(() => {
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  useLayoutEffect(() => {
    setView(undefined)
    if (!open) return
    let current = true
    Promise.all([import('./Diff'), fetchSave(game.id, etag)]).then(
      ([{ Diff }, { payload }]) => current && setView(<Diff cloud={payload} device={JSON.parse(text)} />),
      () =>
        current &&
        setView(
          <p className="notice" role="alert">
            The two could not be compared. Check your connection, then open this again.
          </p>,
        ),
    )
    return () => {
      current = false
    }
  }, [open, game, etag, text])

  const rows = [
    [
      'Progress',
      progress === undefined ? 'Not known' : lead(Math.round(((device!.progress?.progress ?? 0) - (progress?.progress ?? 0)) * 100), (by) => `${by}% further`),
      progress === undefined ? 'Not known' : (progress?.label ?? 'Just started'),
      device!.progress?.label ?? 'Just started',
    ],
    ['Saved', savedAt ? lead(savedAt - updatedAt, longer) : 'Not known', exact(updatedAt), savedAt ? exact(savedAt) : 'Not known'],
    ['Synced size', lead(here - bytes, (by) => `${size(by)} larger`), size(bytes), size(here)],
  ]
  return (
    <>
      <dl className="compare">
        {rows.map(([name, difference, there, local]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <strong>{difference}</strong>
              <span>Cloud: {there}</span>
              <span>This device: {local}</span>
            </dd>
          </div>
        ))}
      </dl>
      <div className="keys" ref={returnToCopy}>
        <button className="key" type="button" ref={toggle} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide changes' : 'See changes'}
        </button>
        {children}
      </div>
      {open && (
        <div className="json diff" ref={returnToCopy} role="region" aria-label="What differs" tabIndex={0} onKeyDown={scrolls}>
          {view}
        </div>
      )}
    </>
  )
}

function Inspector({ game, account, standings }: { game: Game; account: Account; standings: Standings }) {
  const standing = standings[game.id]
  const { cloud, device, copies } = standing
  const { user } = account
  const [picked, setPicked] = useState<Side>()
  const [text, setText] = useState<string>()
  const [lifetime] = useState(() => new AbortController())
  useEffect(() => () => lifetime.abort(), [lifetime])
  const tabs = useRef<HTMLDivElement>(null)
  // The copy that was changed is the place to carry on from.
  const { notice, setNotice, start, dialog, incoming: backup, cancel, fileKey, finish } = useActions(
    (file) => readBackup(game, file),
    () => tabs.current!.querySelector<HTMLElement>('[data-entry]'),
  )
  const side = picked ?? preferred(standing)

  function tab(id: Side) {
    const selected = side === id
    return {
      type: 'button',
      role: 'tab',
      'data-resume': id,
      'aria-selected': selected,
      tabIndex: selected ? 0 : -1,
      'data-entry': selected || undefined,
      onClick: () => setPicked(id),
    } as const
  }

  /** How much later the copy here was saved than the one in the cloud, once the two are known to differ. */
  const later = copies && copies !== 'synced' && device!.savedAt ? device!.savedAt - cloud!.updatedAt : 0
  const save = side === 'cloud' ? cloud : device
  const { exportSave } = useExport(game, standing, side)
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

  const empty =
    side === 'device'
      ? game.locked
        ? `There is no ${game.name} save in this browser.`
        : `Play ${game.name} in this browser and its save appears here.`
      : account.status === 'signed-in'
        ? 'Nothing here yet. The save goes up by itself once you play signed in.'
        : 'Sign in to see your cloud save.'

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
        run: () => finish(uploadDevice(game, user!, body, standing), 'Uploaded to the cloud.', () => setPicked('cloud')),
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
        run: () => finish(restoreCloud(game, user!, standing, lifetime.signal), 'Restored to this device.', () => setPicked('device')),
      },
      !!device,
    )

  const bringIn = () =>
    start(
      {
        ...replaceHere,
        detail: `The save in the file (${summary(backup!)}) ${lostHere}`,
        failure: 'Could not import the save. This browser may be out of space.',
        run: () => finish(importBackups([backup!], user, standings), 'Imported to this device.', () => setPicked('device')),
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
          if (side === 'cloud') return deleteSave(game.id, user!.id, cloud!.etag)
          if (unchanged(game, device)) writeDevice([game.saveKey, noteKey(noteName(game))].flat().map((key) => [key, null]))
          else setNotice(MOVED)
          await refresh()
        },
      },
      true,
    )
  }

  const incoming = useMemo(() => backup && device && against(backup, device), [backup, device])
  const apart = user && !standing.verifiedCloudText
  const canUpload = apart && device && cloudText(game, device)
  const canRestore = apart && cloud
  const uploadKey = (
    <button className="key" type="button" onClick={upload}>
      Upload to cloud
    </button>
  )
  const restoreKey = (
    <button className="key" type="button" onClick={restore}>
      Restore from cloud
    </button>
  )

  return (
    <div className="inspector" data-group>
      <div className="sides" role="tablist" aria-label={`Copies of the ${game.name} save`} ref={tabs}>
        <button {...tab('cloud')}>
          <span>Cloud {later < 0 && <b>{longer(-later)}</b>}</span>
          <strong>
            {cloud ? (
              <>
                Saved <When time={cloud.updatedAt} />
              </>
            ) : (
              'No save'
            )}
          </strong>
          <Meter bytes={cloud?.bytes ?? 0} />
          <small>{cloud ? `${size(cloud.bytes)} of ${size(MAX_SAVE_BYTES)}, version ${cloud.schemaVersion}` : 'Empty'}</small>
        </button>
        <button {...tab('device')}>
          <span>This device {later > 0 && <b>{longer(later)}</b>}</span>
          <strong>{device ? (device.progress?.label ?? 'Just started') : 'No save'}</strong>
          <Meter bytes={device?.bytes ?? 0} />
          <small>{device ? `${size(device.bytes)}, version ${device.schemaVersion}` : 'Empty'}</small>
        </button>
      </div>
      <pre
        className="json"
        data-empty={!save || undefined}
        role="tabpanel"
        data-resume="contents"
        aria-label="Save contents"
        tabIndex={0}
        onKeyDown={scrolls}
      >
        {save ? text : empty}
      </pre>
      {backup ? (
        // Its own element, so that its key takes the focus when it replaces the sync controls.
        <Incoming key="import" label="Save to import" onCancel={cancel} onImport={bringIn} action="Import save">
          <div>
            <strong>{summary(backup)}</strong>
            <p className="file">{backup.name}</p>
            {incoming && (
              <p>
                <Light standing={incoming} />
              </p>
            )}
            <p>
              {versionOf(game, device)}.{' '}
              {device ? `Replaces the save on this device: ${summary(device)}.` : 'There is no save on this device yet.'}
              {cloud && ' The cloud save stays as it is.'}
              {backup.bundled && ` Only the ${game.name} save is taken from this file.`}
            </p>
          </div>
        </Incoming>
      ) : (
        (canUpload || canRestore) && (
          <section key="sync" className="strip" aria-label="Sync">
            <p>
              {!canRestore
                ? 'This save is only on this device.'
                : !canUpload
                  ? 'This save is only in the cloud.'
                  : copies === 'device'
                    ? 'This device has changed since the last sync.'
                    : copies === 'cloud'
                      ? 'The cloud has changed since the last sync.'
                      : 'The two copies are different.'}
            </p>
            {canUpload && canRestore ? (
              <Comparison game={game} standing={standing}>
                {uploadKey}
                {restoreKey}
              </Comparison>
            ) : (
              <div className="keys">{canUpload ? uploadKey : restoreKey}</div>
            )}
          </section>
        )
      )}
      <Note notice={notice} />
      <div className="keys">
        <button className="key" type="button" data-resume={`export-${side}`} disabled={!save} onClick={exportSave}>
          <ActionIcon name="export" />
          Export JSON
        </button>
        {fileKey(`${game.name} save file`, 'Import JSON')}
        <button className="key danger" type="button" data-resume={`delete-${side}`} disabled={!save} onClick={remove}>
          <ActionIcon name="delete" />
          {side === 'cloud' ? 'Delete cloud save' : 'Delete from this device'}
        </button>
      </div>
      {dialog}
    </div>
  )
}
