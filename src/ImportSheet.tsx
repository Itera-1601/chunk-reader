import { useState } from 'react'
import { db, requestPersist } from './db'
import { parseSrt } from './srt'
import { isPack, readPack } from './pack'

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
    let settled = false
    const done = (v?: number) => {
      if (settled) return
      settled = true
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

export default function ImportSheet({ onClose, onDone }: { onClose: () => void; onDone: (id: number | null) => void }) {
  const [manual, setManual] = useState(false)
  const [title, setTitle] = useState('')
  const [audio, setAudio] = useState<File | null>(null)
  const [srt, setSrt] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [titleEdited, setTitleEdited] = useState(false)

  // One or more .chunk files: each carries title, subtitles and audio, so they are saved right away.
  const importPacks = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setError('')
    const ids: number[] = []
    const failed: string[] = []
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      setBusy(`取り込み中… (${i + 1}/${files.length})`)
      try {
        if (!(await isPack(f))) throw new Error('not a pack')
        const p = await readPack(f)
        const duration = await readDuration(p.audio)
        ids.push(
          await db.items.add({
            title: p.title,
            source: p.source,
            createdAt: Date.now(),
            cues: p.cues,
            audio: p.audio,
            audioName: f.name,
            duration,
          }),
        )
      } catch {
        failed.push(f.name)
      }
    }
    setBusy('')
    if (ids.length) await requestPersist()
    if (failed.length) {
      setError(`読み込めなかったファイルがあります：${failed.join('、')}。.chunk ファイルか確認してください。`)
      return
    }
    onDone(ids.length === 1 ? ids[0] : null)
  }

  const pickAudio = (f: File | null) => {
    setAudio(f)
    if (f && !titleEdited && !srt) setTitle(baseName(f.name))
  }
  const pickSrt = (f: File | null) => {
    setSrt(f)
    if (f && !titleEdited) setTitle(baseName(f.name))
  }

  const saveManual = async () => {
    setError('')
    if (!audio || !srt) {
      setError('音声ファイルと字幕ファイルの両方を選んでください。')
      return
    }
    setBusy('保存中…')
    try {
      const cues = parseSrt(await srt.text())
      if (cues.length === 0) {
        setError('字幕ファイルから字幕を読み取れませんでした。.srt 形式のファイルか確認してください。')
        setBusy('')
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
    } catch {
      setError('保存できませんでした。iPhoneの空き容量を確認して、もう一度試してください。')
      setBusy('')
    }
  }

  return (
    <div className="sheet-backdrop" onClick={busy ? undefined : onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="imp-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="imp-title">動画を追加</h2>

        <label className="pick">
          <span className="pick-title">まとめファイル（.chunk）を選ぶ</span>
          <span className="pick-sub">音声と英日台本が1つになったファイルです。複数まとめて選べます。</span>
          <input id="imp-pack" type="file" multiple disabled={!!busy} onChange={(e) => importPacks(e.target.files)} />
        </label>

        <button className="link" onClick={() => setManual(!manual)} aria-expanded={manual}>
          {manual ? '▾' : '▸'} 音声と字幕を別々に選ぶ
        </button>

        {manual && (
          <div className="manual">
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
            <div className="sheet-actions">
              <button className="btn primary" onClick={saveManual} disabled={!!busy}>
                保存
              </button>
            </div>
          </div>
        )}

        {busy && <p className="busy">{busy}</p>}
        {error && <p className="error">{error}</p>}

        <div className="sheet-actions">
          <button className="btn" onClick={onClose} disabled={!!busy}>
            閉じる
          </button>
        </div>
      </div>
    </div>
  )
}
