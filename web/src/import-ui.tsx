import type { ReactNode } from 'react'
import { bytesOf } from './check'
import type { DeviceSave } from './standing'
import { type Backup, size } from './sync'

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

export const summary = (save: Pick<Backup, 'progress' | 'bytes'> | DeviceSave) =>
  `${save.progress?.label ?? 'Just started'}, ${size('bytes' in save ? save.bytes : bytesOf(save.text))}`

/** What a file holds, before any of it is on this device. */
export const Incoming = ({ label, onCancel, children }: { label: string; onCancel(): void; children: ReactNode }) => (
  <section
    className="strip"
    aria-label={label}
    onKeyDown={(event) => {
      if (event.key !== 'Escape') return
      // Otherwise Escape leaves the page.
      event.preventDefault()
      onCancel()
    }}
  >
    {children}
  </section>
)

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
