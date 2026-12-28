import { type ComponentProps, useLayoutEffect, useRef, useState } from 'react'
import { getAccount, refresh } from './account'
import { type Game, GAMES } from './catalog'
import { fetchSave } from './cloud'
import { MAX_FILE_BYTES, type Standing, type Standings } from './standing'

const ACTION_ICONS = {
  copy: 'M7.5 7.5h9v9h-9zM12.5 7.5v-4h-9v9h4',
  enlarge: 'M12 3.5h4.5V8M8 16.5H3.5V12M16.5 3.5l-5 5M3.5 16.5l5-5',
  export: 'M10 3v9M6.5 8.5 10 12l3.5-3.5M4 16.5h12',
  import: 'M10 12V3M6.5 6.5 10 3l3.5 3.5M4 16.5h12',
  previous: 'm12 4.5-5.5 5.5 5.5 5.5',
  next: 'm8 4.5 5.5 5.5L8 15.5',
  delete: 'M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5l.7 11h7.6l.7-11M8.5 8.5v5M11.5 8.5v5',
}

export const ActionIcon = ({ name }: { name: keyof typeof ACTION_ICONS }) =>
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
    <path d={ACTION_ICONS[name]} />
  </svg>

export function ActionKey({ name, children, ...props }: ComponentProps<'button'> & { name: keyof typeof ACTION_ICONS }) {
  return (
    <button className={name === 'delete' ? 'key danger' : 'key'} type="button" {...props}>
      <ActionIcon name={name} />
      {children}
    </button>
  )
}

export type Side = 'cloud' | 'device'

/** The cloud save, or this device's when that is the only one. */
export const preferred = ({ cloud }: Standing): Side => (cloud ? 'cloud' : 'device')

async function readPayload(game: Game, { device, cloud, verifiedCloudText }: Standing, side: Side): Promise<unknown> {
  if (side === 'device') return device!.save
  return verifiedCloudText ? JSON.parse(verifiedCloudText) : (await fetchSave(game.id, cloud!.etag)).payload
}

function pretty(value: unknown) {
  const text = JSON.stringify(value, null, 2)
  // A UTF-16 code unit costs at most three UTF-8 bytes. Measure only files that might need compact JSON.
  return text.length > MAX_FILE_BYTES / 3 && new Blob([text]).size > MAX_FILE_BYTES ? JSON.stringify(value) : text
}

/** The save itself as readable JSON, the same shape the game keeps. */
export const readSave = async (game: Game, standing: Standing, side: Side) => pretty(await readPayload(game, standing, side))

type SaveFile = { name: string; text: string }

function download({ name, text }: SaveFile): void {
  const link = document.createElement('a')
  link.download = name
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  try {
    link.href = url
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Reads can be shared with the inspector. Only the button that started the download can finish it. */
function useDownload(read: () => Promise<SaveFile>, report: (ok: boolean) => void, copy?: Standing['device'] | string) {
  const pending = useRef<Promise<SaveFile>>(undefined)
  useLayoutEffect(() => () => { pending.current = undefined }, [copy])

  return async () => {
    if (pending.current) return
    const request = read()
    pending.current = request
    let ok = false
    try {
      const file = await request
      if (pending.current !== request) return
      download(file)
      ok = true
    } catch {
      if (pending.current !== request) return
      void refresh()
    }
    pending.current = undefined
    report(ok)
  }
}

/** Both export keys read the same copy. The game page also shows a receipt. */
export function useExport(game: Game, standing: Standing, side?: Side) {
  const source = side ?? preferred(standing)
  const [exported, setExported] = useState<Side | false>()
  const copy = source === 'cloud' ? standing.cloud?.etag : standing.device
  useLayoutEffect(() => {
    // An outage can take away the cloud copy just as we report the failed read.
    setExported((last) => last === false && getAccount().status === 'offline' ? false : undefined)
  }, [copy])

  const exportSave = useDownload(async () => {
    setExported(undefined)
    return { name: `${game.id}-${source}-save.json`, text: await readSave(game, standing, source) }
  }, (ok) => setExported(ok && source), copy)
  const key = (
    <ActionKey name="export" data-resume={side && `export-${side}`} disabled={!copy} onClick={exportSave}>
      {side ? 'Export JSON' : 'Export save'}
    </ActionKey>
  )
  const receipt = (
    <p className={exported === false ? 'notice' : 'done'} role="status">
      {exported !== undefined && (exported ? `Exported ${game.name} (${exported}).` : 'Could not export. Check your connection.')}
    </p>
  )
  return { key, receipt }
}

export const savedGames = (standings: Standings) => GAMES.filter(({ id }) => standings[id].cloud ?? standings[id].device)

/** Builds one file with a save from every game that has one, which copy each is and when it was saved. All of them, or it fails. */
async function bundle(standings: Standings): Promise<SaveFile> {
  const saves = await Promise.all(
    savedGames(standings).map(async (game) => {
      const standing = standings[game.id]
      const source = preferred(standing)
      const savedAt = standing.cloud ? standing.cloud.updatedAt : standing.device!.savedAt
      return [game.id, { source, savedAt, save: await readPayload(game, standing, source) }]
    }),
  )
  const exportedAt = new Date().toISOString()
  return {
    name: `kslop-saves-${exportedAt.slice(0, 19).replaceAll(':', '-')}.json`,
    text: pretty({ exportedAt, saves: Object.fromEntries(saves) }),
  }
}

export const useExportAll = (standings: Standings, report: (ok: boolean) => void) => useDownload(() => bundle(standings), report)
