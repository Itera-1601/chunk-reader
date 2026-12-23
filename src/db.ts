import Dexie, { type Table } from 'dexie'

export type Cue = { s: number; e: number; en: string; ja: string }

export type Item = {
  id?: number
  title: string
  createdAt: number
  cues: Cue[]
  audio: Blob
  audioName: string
  source?: string
  duration?: number
  lastPos?: number
  /** Saved A–B repeat range, as cue indexes (inclusive). */
  rangeA?: number
  rangeB?: number
  /** Times the whole item was heard (every line, across sessions). */
  watchCount?: number
  /** Lines heard in the current pass, one '0'/'1' per line. */
  watchMarks?: string
  /** Completed listens per one-minute block, by block index. */
  minuteCounts?: number[]
}

export const isVideo = (it: Pick<Item, 'audio' | 'audioName'>) =>
  it.audio.type.startsWith('video/') || /\.(mp4|mov|m4v)$/i.test(it.audioName)

/** Everything lives on the device: titles, subtitles and the audio itself. */
class ReaderDB extends Dexie {
  items!: Table<Item, number>
  constructor() {
    super('chunk-reader')
    this.version(1).stores({ items: '++id, createdAt' })
  }
}

export const db = new ReaderDB()

/** Ask the browser not to evict our data under storage pressure (best effort). */
export async function requestPersist(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true
    return (await navigator.storage?.persist?.()) ?? false
  } catch {
    return false
  }
}
