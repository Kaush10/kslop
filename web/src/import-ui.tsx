import { type ReactNode, useEffectEvent, useLayoutEffect, useRef } from 'react'
import type { Game } from './catalog'
import { cloudText } from './check'
import { pageShortcut, usingKeyboard } from './focus'
import { type DeviceSave, size, type Standing } from './standing'
import type { Backup } from './sync'

/** Something that cannot be taken back. `run` rejects when it could not be done. */
export interface Question {
  title: string
  detail: string
  extra?: string
  pendingAct?: string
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
export function against({ game, text, save, savedAt, exportedAt }: Backup, device: DeviceSave): Pick<Standing, 'light' | 'status'> {
  if (cloudText(game, { save, text: text ?? JSON.stringify(save) }) === cloudText(game, device)) return { light: 'on', status: 'Same progress as here' }
  const here = device.savedAt
  const by = here ? (savedAt ?? Math.min(exportedAt ?? here, here)) - here : 0
  return { light: 'warn', status: `${by > 0 ? 'Newer than' : by < 0 ? 'Older than' : 'Differs from'} this device` }
}

/** Answers keys for one part of the page. The part with the focus goes first, then the others in the order they appeared. */
export function useKeys(part: () => HTMLElement, answer: (event: KeyboardEvent) => void) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!event.repeat && pageShortcut(event) && !document.querySelector('dialog[open]')) answer(event)
  })
  useLayoutEffect(() => {
    const node = part()
    // One that answers prevents the default, which stops the rest.
    node.addEventListener('keydown', onKey)
    document.addEventListener('keydown', onKey)
    return () => {
      node.removeEventListener('keydown', onKey)
      document.removeEventListener('keydown', onKey)
    }
  }, [])
}

/** What a file holds, before any of it is on this device. */
export function Incoming({ label, action, onCancel, onImport, working, disabled, children }: {
  label: string
  action: string
  onCancel(): void
  onImport(): void
  working: boolean
  disabled?: boolean
  children: ReactNode
}) {
  const strip = useRef<HTMLElement>(null)
  useKeys(() => strip.current!, (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    if (!working) onCancel()
  })
  useLayoutEffect(() => {
    // Keep the focused action above the tabs even when the whole review cannot fit.
    strip.current!.scrollIntoView({ block: 'end' })
  }, [])
  return (
    <section className="strip" aria-label={label} ref={strip}>
      {children}
      <div className="keys">
        <button className="key" type="button" disabled={working} onClick={onCancel}>
          Cancel
        </button>
        <button className="key main" type="button" autoFocus disabled={working || disabled} onClick={({ currentTarget }) => {
          // Safari needs a focused opener to return to when the player chooses Keep.
          currentTarget.focus({ focusVisible: usingKeyboard })
          onImport()
        }}>
          {action}
        </button>
      </div>
    </section>
  )
}
