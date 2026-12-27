import { etagOf, type GameId, type GameRecord } from 'kslop/contract'
import { GAMES_BY_ID } from './catalog'
import { bytesOf, cloudText } from './check'
import { type Checked, type Copies, noteName, readCachedNote, readDeviceSave } from './standing'

const etagCache = new Map<GameId, { version: number; text: string; bytes: number; etag: string }>()

function cachedBytes(id: GameId, text: string): number {
  const cached = etagCache.get(id)
  return cached && cached.text === text ? cached.bytes : bytesOf(text)
}

async function cachedEtag(id: GameId, version: number, text: string, bytes: number): Promise<string> {
  const cached = etagCache.get(id)
  if (cached && cached.version === version && cached.text === text) return cached.etag
  const etag = await etagOf(version, text)
  etagCache.set(id, { version, text, bytes, etag })
  return etag
}

/** Tells the copies apart by the rules the SDK syncs by, from the note it left here and what the API lists. */
export async function checkSave(record: GameRecord, userId: string): Promise<GameRecord & { checked?: Checked | undefined }> {
  const { gameId, save } = record
  const game = GAMES_BY_ID[gameId]
  const device = save && game && readDeviceSave(game)
  const text = device && cloudText(game, device)
  if (!text) return record
  const textBytes = cachedBytes(game.id, text)
  const compare = async (): Promise<Copies> => {
    let sameVersionTag: string | undefined
    if (textBytes === save.bytes) {
      sameVersionTag = await cachedEtag(game.id, save.schemaVersion, text, textBytes)
      if (sameVersionTag === save.etag) return 'synced'
    }
    const note = readCachedNote(noteName(game))
    if (note?.userId !== userId) return 'apart'
    if (note.etag === save.etag) return 'device'
    if (note.etag) {
      const noteTag =
        note.schemaVersion === save.schemaVersion && sameVersionTag
          ? sameVersionTag
          : await cachedEtag(game.id, note.schemaVersion, text, textBytes)
      if (noteTag === note.etag) return 'cloud'
    }
    // This device's last upload arrived, but the answer never did.
    return note.sent === save.etag ? 'device' : 'apart'
  }
  const copies = await compare().catch(() => undefined)
  return { ...record, checked: copies && { text: device.text, cloudText: text, copies } }
}
