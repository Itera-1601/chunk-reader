import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { db, type Item } from './db'
import { fmt } from './srt'

type Mode = 'show' | 'hide' | 'off'
const RATES: [number, string][] = [
  [1, '1.0×'],
  [0.75, '0.75×'],
  [0.9, '0.9×'],
  [1.25, '1.25×'],
]

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v == null ? fallback : (JSON.parse(v) as T)
  } catch {
    return fallback
  }
}
function store(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    /* storage unavailable: keep the in-memory value */
  }
}

function Chunks({ text, sep, q }: { text: string; sep: string | RegExp; q: string }) {
  const parts = text.split(sep).map((p) => p.trim())
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && <span className="sl">/</span>}
          <Highlight text={p} q={q} />
        </span>
      ))}
    </>
  )
}

function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>
  const i = text.toLowerCase().indexOf(q)
  if (i < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  )
}

export default function Reader({ id, onBack }: { id: number; onBack: () => void }) {
  const [item, setItem] = useState<Item | null | undefined>(undefined)
  const [src, setSrc] = useState('')
  const [mode, setMode] = useState<Mode>(() => load('mode', 'show'))
  const [slash, setSlash] = useState<boolean>(() => load('slash', true))
  const [follow, setFollow] = useState<boolean>(() => load('follow', true))
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState<Set<number>>(new Set())
  const [cur, setCur] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [dur, setDur] = useState(0)
  const [loop, setLoop] = useState(false)
  const [rateIdx, setRateIdx] = useState(0)
  const [msg, setMsg] = useState('')

  const au = useRef<HTMLAudioElement>(null)
  const loopIdx = useRef(-1)
  const listRef = useRef<HTMLOListElement>(null)
  const lastSaved = useRef(0)

  useEffect(() => {
    let url = ''
    db.items.get(id).then((it) => {
      setItem(it ?? null)
      if (it) {
        url = URL.createObjectURL(it.audio)
        setSrc(url)
        if (it.duration) setDur(it.duration)
      }
    })
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [id])

  useEffect(() => store('mode', mode), [mode])
  useEffect(() => store('slash', slash), [slash])
  useEffect(() => store('follow', follow), [follow])

  const cues = item?.cues ?? []

  const idxAt = useCallback(
    (t: number) => {
      let lo = 0,
        hi = cues.length - 1,
        a = -1
      while (lo <= hi) {
        const m = (lo + hi) >> 1
        if (cues[m].s <= t + 0.05) {
          a = m
          lo = m + 1
        } else hi = m - 1
      }
      return a
    },
    [cues],
  )

  const showMsg = (t: string) => {
    setMsg(t)
    window.setTimeout(() => setMsg(''), 4000)
  }

  const playFrom = useCallback(
    (i: number) => {
      const a = au.current
      if (!a || cues.length === 0) return
      i = Math.max(0, Math.min(cues.length - 1, i))
      if (loop) loopIdx.current = i
      const t = cues[i].s
      setCur(i)
      const seek = () => {
        try {
          a.currentTime = t
        } catch {
          /* not seekable yet */
        }
      }
      if (a.readyState >= 1) seek()
      else a.addEventListener('loadedmetadata', seek, { once: true })
      // play() must be called inside the tap for iOS to allow sound.
      const p = a.play()
      p?.then(() => {
        if (Math.abs(a.currentTime - t) > 1) seek()
      }).catch(() => showMsg('音声を再生できませんでした。もう一度タップしてください。'))
    },
    [cues, loop],
  )

  // Restore the last position once the audio is ready.
  useEffect(() => {
    const a = au.current
    if (!a || !item?.lastPos) return
    const restore = () => {
      try {
        a.currentTime = item.lastPos!
      } catch {
        /* ignore */
      }
      setTime(item.lastPos!)
      setCur(idxAt(item.lastPos!))
    }
    if (a.readyState >= 1) restore()
    else a.addEventListener('loadedmetadata', restore, { once: true })
  }, [src]) // eslint-disable-line react-hooks/exhaustive-deps

  const onTime = () => {
    const a = au.current!
    const t = a.currentTime
    if (loopIdx.current >= 0 && cues[loopIdx.current] && t >= cues[loopIdx.current].e) {
      a.currentTime = cues[loopIdx.current].s
      return
    }
    setTime(t)
    const i = idxAt(t)
    if (i !== cur) setCur(i)
    if (Math.abs(t - lastSaved.current) > 5) {
      lastSaved.current = t
      db.items.update(id, { lastPos: t }).catch(() => {})
    }
  }

  // Keep the current line in view while playing.
  useEffect(() => {
    if (!follow || cur < 0) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-i="${cur}"]`)
    if (!el) return
    const b = el.getBoundingClientRect()
    if (b.top < 120 || b.bottom > window.innerHeight - 150) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [cur, follow])

  // Lock screen / AirPods controls.
  useEffect(() => {
    const ms = navigator.mediaSession
    if (!ms || !item) return
    try {
      ms.metadata = new MediaMetadata({ title: item.title, artist: 'Chunk Reader' })
      ms.setActionHandler('play', () => au.current?.play())
      ms.setActionHandler('pause', () => au.current?.pause())
      ms.setActionHandler('previoustrack', () => playFrom(idxAt(au.current?.currentTime ?? 0) - 1))
      ms.setActionHandler('nexttrack', () => playFrom(idxAt(au.current?.currentTime ?? 0) + 1))
    } catch {
      /* not supported */
    }
  }, [item, playFrom, idxAt])

  const toggleLoop = () => {
    const on = !loop
    setLoop(on)
    loopIdx.current = on ? Math.max(0, idxAt(au.current?.currentTime ?? 0)) : -1
  }
  const cycleRate = () => {
    const n = (rateIdx + 1) % RATES.length
    setRateIdx(n)
    if (au.current) au.current.playbackRate = RATES[n][0]
  }
  const togglePlay = () => {
    const a = au.current
    if (!a) return
    if (a.paused) {
      if (cur < 0) playFrom(0)
      else a.play().catch(() => showMsg('音声を再生できませんでした。'))
    } else a.pause()
  }
  const back = () => {
    const a = au.current
    if (!a) return
    const i = idxAt(a.currentTime)
    playFrom(i >= 0 && a.currentTime - cues[i].s > 1.5 ? i : i - 1)
  }

  const q = query.trim().toLowerCase()
  const visible = useMemo(
    () => cues.map((c, i) => ({ c, i })).filter(({ c }) => !q || c.en.toLowerCase().includes(q) || c.ja.toLowerCase().includes(q)),
    [cues, q],
  )

  const onRowTap = (i: number, target: HTMLElement) => {
    if (mode === 'hide' && target.closest('.ja') && !shown.has(i)) {
      setShown(new Set(shown).add(i))
      return
    }
    playFrom(i)
  }

  if (item === undefined) return <div className="page" />
  if (item === null)
    return (
      <div className="page">
        <button className="back" onClick={onBack}>‹ 再生リスト</button>
        <p className="empty-state">この動画は見つかりませんでした。削除された可能性があります。</p>
      </div>
    )

  return (
    <div className={`page reader mode-${mode}${slash ? '' : ' noslash'}`}>
      <header className="reader-head">
        <button className="back" onClick={onBack}>‹ 再生リスト</button>
        <h1>{item.title}</h1>
        <p className="sub">
          行をタップすると、その英文から音声が流れます。
          {item.source && (
            <>
              {' '}
              <a href={item.source} target="_blank" rel="noopener noreferrer">YouTubeで見る</a>
            </>
          )}
        </p>
      </header>

      <div className="bar">
        <div className="seg" role="group" aria-label="日本語訳の表示">
          {(
            [
              ['show', '訳あり'],
              ['hide', 'タップで訳'],
              ['off', '英語のみ'],
            ] as [Mode, string][]
          ).map(([m, label]) => (
            <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); setShown(new Set()) }}>
              {label}
            </button>
          ))}
        </div>
        <div className="seg">
          <button aria-pressed={slash} onClick={() => setSlash(!slash)}>／区切り</button>
        </div>
        <input className="find" type="search" placeholder="英語・日本語で検索" aria-label="検索" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      <ol className="rows" ref={listRef}>
        {visible.map(({ c, i }) => (
          <li
            key={i}
            data-i={i}
            className={`row${i === cur ? ' now' : ''}`}
            tabIndex={0}
            role="button"
            aria-label={`${fmt(c.s)}から再生`}
            onClick={(e) => onRowTap(i, e.target as HTMLElement)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                playFrom(i)
              }
            }}
          >
            <span className="ts">{fmt(c.s)}</span>
            <div className="txt">
              <div className="en">
                <Chunks text={c.en} sep=" / " q={q} />
              </div>
              {c.ja && (
                <div className={`ja${shown.has(i) ? ' shown' : ''}`}>
                  <Chunks text={c.ja} sep="/" q={q} />
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      {visible.length === 0 && <p className="empty-state">一致する字幕はありません。</p>}

      <div className="dock">
        <div className="dock-in">
          <input
            type="range"
            min={0}
            max={1000}
            value={dur ? Math.round((time / dur) * 1000) : 0}
            aria-label="再生位置"
            onChange={(e) => {
              const a = au.current
              if (!a || !dur) return
              a.currentTime = (Number(e.target.value) / 1000) * dur
              if (loop) loopIdx.current = idxAt(a.currentTime)
            }}
          />
          <div className="ctrl">
            <button className="btn" aria-label="前の行" onClick={back}>⏮</button>
            <button className="btn primary" onClick={togglePlay}>{playing ? '一時停止' : '再生'}</button>
            <button className="btn" aria-label="次の行" onClick={() => playFrom(idxAt(au.current?.currentTime ?? 0) + 1)}>⏭</button>
            <button className="btn" aria-pressed={loop} onClick={toggleLoop}>1行リピート</button>
            <button className="btn" onClick={cycleRate}>{RATES[rateIdx][1]}</button>
            <button className="btn" aria-pressed={follow} onClick={() => setFollow(!follow)}>自動スクロール</button>
            <span className="time">
              {fmt(time)} / {fmt(dur)}
            </span>
          </div>
          {msg && <div className="msg">{msg}</div>}
        </div>
      </div>

      <audio
        ref={au}
        src={src}
        preload="auto"
        onTimeUpdate={onTime}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          setPlaying(false)
          if (au.current) db.items.update(id, { lastPos: au.current.currentTime }).catch(() => {})
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (isFinite(d)) setDur(d)
        }}
        onError={() => showMsg('音声ファイルを読み込めませんでした。')}
      />
    </div>
  )
}
