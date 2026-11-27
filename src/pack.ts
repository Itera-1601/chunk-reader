import type { Cue } from './db'

/**
 * .chunk file layout (version 1):
 *   "CHNK1\n"            6 bytes magic
 *   uint32 big-endian    length N of the JSON header
 *   N bytes              UTF-8 JSON: { title, source?, audioType, cues: [{s,e,en,ja}] }
 *   rest                 the audio file bytes
 */
export type Pack = { title: string; source?: string; audioType: string; cues: Cue[]; audio: Blob }

const MAGIC = 'CHNK1\n'

export async function isPack(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, MAGIC.length).arrayBuffer())
  return new TextDecoder().decode(head) === MAGIC
}

export async function readPack(file: File): Promise<Pack> {
  const lenBytes = new DataView(await file.slice(MAGIC.length, MAGIC.length + 4).arrayBuffer())
  const n = lenBytes.getUint32(0, false)
  const start = MAGIC.length + 4
  const meta = JSON.parse(new TextDecoder().decode(await file.slice(start, start + n).arrayBuffer()))
  if (!Array.isArray(meta.cues) || meta.cues.length === 0) throw new Error('no cues')
  const audioType: string = meta.audioType || 'audio/mp4'
  // Copy the media bytes out of the picked file. A Blob that is only a slice of the
  // picked File can stop playing on iOS once the picker's temporary file is gone.
  const bytes = await file.slice(start + n).arrayBuffer()
  return {
    title: String(meta.title || file.name.replace(/\.chunk$/i, '')),
    source: typeof meta.source === 'string' ? meta.source : undefined,
    audioType,
    cues: meta.cues.map((c: Cue) => ({ s: +c.s, e: +c.e, en: String(c.en), ja: String(c.ja ?? '') })),
    audio: new Blob([bytes], { type: audioType }),
  }
}
