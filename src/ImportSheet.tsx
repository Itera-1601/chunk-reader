import { useState } from 'react'
import { db, requestPersist } from './db'
import { parseSrt } from './srt'

function baseName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/\.en-ja$/i, '')
    .replace(/[_]+/g, ' ')
    .trim()
}

function readDuration(blob: Blob): Promise<number | undefined> {
  return new Promise((resolve) => {
    const a = document.createElement('audio')
    const url = URL.createObjectURL(blob)
    const done = (v?: number) => {
      URL.revokeObjectURL(url)
      resolve(v)
    }
    a.preload = 'metadata'
    a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : undefined)
    a.onerror = () => done(undefined)
    setTimeout(() => done(undefined), 8000)
    a.src = url
  })
}

export default function ImportSheet({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const [title, setTitle] = useState('')
  const [audio, setAudio] = useState<File | null>(null)
  const [srt, setSrt] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [titleEdited, setTitleEdited] = useState(false)

  // Suggest a title from the subtitle file name first, since it usually carries the video name.
  const pickAudio = (f: File | null) => {
    setAudio(f)
    if (f && !titleEdited && !srt) setTitle(baseName(f.name))
  }
  const pickSrt = (f: File | null) => {
    setSrt(f)
    if (f && !titleEdited) setTitle(baseName(f.name))
  }

  const save = async () => {
    setError('')
    if (!audio || !srt) {
      setError('音声ファイルと字幕ファイルの両方を選んでください。')
      return
    }
    setBusy(true)
    try {
      const cues = parseSrt(await srt.text())
      if (cues.length === 0) {
        setError('字幕ファイルから字幕を読み取れませんでした。.srt 形式のファイルか確認してください。')
        setBusy(false)
        return
      }
      const duration = await readDuration(audio)
      const id = await db.items.add({
        title: title.trim() || baseName(audio.name),
        createdAt: Date.now(),
        cues,
        audio,
        audioName: audio.name,
        duration,
      })
      await requestPersist()
      onDone(id)
    } catch (e) {
      setError('保存できませんでした。iPhoneの空き容量を確認して、もう一度試してください。')
      setBusy(false)
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="imp-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="imp-title">動画を追加</h2>

        <label className="field">
          <span>音声ファイル（.m4a / .mp3 / .mp4）</span>
          <input id="imp-audio" type="file" accept="audio/*,video/mp4,.m4a,.mp3,.mp4" onChange={(e) => pickAudio(e.target.files?.[0] ?? null)} />
        </label>

        <label className="field">
          <span>英日字幕ファイル（.srt）</span>
          <input id="imp-srt" type="file" onChange={(e) => pickSrt(e.target.files?.[0] ?? null)} />
        </label>

        <label className="field">
          <span>タイトル</span>
          <input id="imp-title-input" type="text" value={title} placeholder="例：Growing Up Poor" onChange={(e) => { setTitle(e.target.value); setTitleEdited(true) }} />
        </label>

        {error && <p className="error">{error}</p>}

        <div className="sheet-actions">
          <button className="btn" onClick={onClose} disabled={busy}>
            キャンセル
          </button>
          <button className="btn primary" onClick={save} disabled={busy}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  )
}
