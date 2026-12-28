import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import type { Game } from './catalog'
import { cloudText } from './check'
import { type DeviceSave, size, type Standing } from './standing'
import type { Backup } from './sync'

/** Something that cannot be taken back. `run` rejects when it could not be done. */
export interface Question {
  title: string
  detail: string
  keep: string
  act: string
  failure: string
  run(): Promise<void>
}

export const FOREVER = 'What is replaced cannot be brought back. Export it first if you might want it.'

export const summary = ({ progress, bytes }: Pick<Backup, 'progress' | 'bytes'>) => `${progress?.label ?? 'Just started'}, ${size(bytes)}`

/** The version a save goes by once it is here, which a file does not say. */
export const versionOf = ({ schemaVersion }: Game, device: DeviceSave | null) =>
  `Imports as version ${schemaVersion}${device && device.schemaVersion !== schemaVersion ? `, over version ${device.schemaVersion}` : ''}`

/**
 * How a save in a file stands against the one here: by what syncs, then by when each was saved. A file with no time for
 * the save still says when it was made, and the save in it cannot be newer than that.
 */
export function against({ game, text, savedAt }: Backup, device: DeviceSave, exportedAt = Infinity): Pick<Standing, 'light' | 'status'> {
  if (cloudText(game, { ...device, text: text! }) === cloudText(game, device)) return { light: 'on', status: 'Same progress as here' }
  const here = device.savedAt
  const by = here ? (savedAt ?? Math.min(exportedAt, here)) - here : 0
  return { light: 'warn', status: `${by > 0 ? 'Newer than' : by < 0 ? 'Older than' : 'Differs from'} this device` }
}

/** What a file holds, before any of it is on this device. */
export function Incoming({ label, onCancel, children }: { label: string; onCancel(): void; children: ReactNode }) {
  // Otherwise Escape leaves the page. Held down, it closes one thing.
  function onKey(event: KeyboardEvent | ReactKeyboardEvent) {
    if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || document.querySelector('dialog[open]')) return
    event.preventDefault()
    onCancel()
  }
  // With the focus elsewhere on the page too. The one it is in, if two are up, has already answered.
  useEffect(() => {
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })
  // Its key at the bottom takes the focus. On a phone that alone would leave the first games above the screen.
  const strip = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    strip.current!.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <section className="strip" aria-label={label} ref={strip} onKeyDown={onKey}>
      {children}
    </section>
  )
}

export const ImportKeys = ({ onCancel, onImport, disabled, children }: { onCancel(): void; onImport(): void; disabled?: boolean; children: string }) => (
  <div className="keys">
    <button className="key" type="button" onClick={onCancel}>
      Cancel
    </button>
    <button className="key main" type="button" autoFocus disabled={disabled} onClick={onImport}>
      {children}
    </button>
  </div>
)
