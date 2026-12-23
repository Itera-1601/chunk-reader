import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import { fmt } from './srt'
import ImportSheet from './ImportSheet'

function useStorageEstimate(dep: unknown) {
  const [text, setText] = useState('')
  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then((e) => {
        if (e.usage != null) setText(`使用容量 ${(e.usage / 1024 / 1024).toFixed(1)} MB`)
      })
      .catch(() => {})
  }, [dep])
  return text
}

export default function Library({ onOpen }: { onOpen: (id: number) => void }) {
  const items = useLiveQuery(() => db.items.orderBy('createdAt').reverse().toArray(), [])
  const [importing, setImporting] = useState(false)
  const usage = useStorageEstimate(items?.length)

  const remove = async (id: number, title: string) => {
    if (!window.confirm(`「${title}」を削除しますか？音声と字幕がこのiPhoneから消えます。`)) return
    await db.items.delete(id)
  }

  return (
    <div className="page">
      <header className="lib-head">
        <div>
          <div className="eyebrow">Chunk Reader</div>
          <h1>再生リスト</h1>
        </div>
        <button className="btn primary" onClick={() => setImporting(true)}>
          ＋ 追加
        </button>
      </header>

      {items === undefined ? null : items.length === 0 ? (
        <div className="empty-state">
          <p className="empty-title">まだ何も入っていません</p>
          <p>
            「＋ 追加」から、まとめファイル（.chunk）を選んでください。音声ファイルと英日字幕ファイル（.srt）を別々に選ぶこともできます。取り込んだデータはこのiPhoneの中に保存され、オフラインでも再生できます。
          </p>
        </div>
      ) : (
        <ul className="lib-list">
          {items.map((it) => (
            <li key={it.id} className="lib-item">
              <button className="lib-open" onClick={() => onOpen(it.id!)}>
                <span className="lib-title">{it.title}</span>
                <span className="lib-meta">
                  {it.cues.length}行{it.duration ? ` ・ ${fmt(it.duration)}` : ''}
                  {` ・ 通し ${it.watchCount ?? 0}回`}
                  {it.lastPos ? ` ・ 続きから ${fmt(it.lastPos)}` : ''}
                </span>
              </button>
              <button className="lib-del" aria-label={`${it.title}を削除`} onClick={() => remove(it.id!, it.title)}>
                削除
              </button>
            </li>
          ))}
        </ul>
      )}

      <footer className="lib-foot">{usage}{usage ? ' ・ ' : ''}バージョン {__APP_VERSION__}</footer>
      {importing && <ImportSheet onClose={() => setImporting(false)} onDone={(id) => { setImporting(false); if (id != null) onOpen(id) }} />}
    </div>
  )
}
