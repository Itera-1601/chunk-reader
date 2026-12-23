import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { db, isVideo, type Item } from './db'
import { fmt } from './srt'

type Mode = 'show' | 'hide' | 'off'
type Repeat = 'off' | 'line' | 'each' | 'minute' | 'range' | 'all'

const RATES: [number, string][] = [
  [1, '1.0×'],
  [0.75, '0.75×'],
  [0.9, '0.9×'],
  [1.25, '1.25×'],
]
const REPEATS: [Repeat, string][] = [
  ['off', 'オフ'],
  ['line', '1行'],
  ['each', '文ごと'],
  ['minute', '1分'],
  ['range', '区間'],
  ['all', '全体'],
]
const LONG_PRESS_MS = 450
const EACH_COUNTS = [2, 3, 5]
// A line counts as heard once this share of it has actually played.
const HEARD_SHARE = 0.8
const BLOCK_SEC = 60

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

const Icon = {
  prev: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 5v14M19 5l-9 7 9 7z" />
    </svg>
  ),
  next: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 5v14M5 5l9 7-9 7z" />
    </svg>
  ),
  play: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5v14l11-7z" />
    </svg>
  ),
  pause: (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  ),
  search: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </svg>
  ),
  more: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  ),
  shrink: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
    </svg>
  ),
  grow: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </svg>
  ),
}

export default function Reader({ id, onBack }: { id: number; onBack: () => void }) {
  const [item, setItem] = useState<Item | null | undefined>(undefined)
  const [src, setSrc] = useState('')
  const [mode, setMode] = useState<Mode>(() => load('mode', 'show'))
  const [slash, setSlash] = useState<boolean>(() => load('slash', true))
  const [follow, setFollow] = useState<boolean>(() => load('follow', true))
  const [repeat, setRepeat] = useState<Repeat>(() => load('repeat', 'off'))
  const [smallVideo, setSmallVideo] = useState<boolean>(() => load('smallVideo', false))
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [shown, setShown] = useState<Set<number>>(new Set())
  const [cur, setCur] = useState(-1)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [dur, setDur] = useState(0)
  const [rateIdx, setRateIdx] = useState(0)
  const [msg, setMsg] = useState('')
  const [needsTap, setNeedsTap] = useState(false)
  const [rangeA, setRangeA] = useState<number | null>(null)
  const [rangeB, setRangeB] = useState<number | null>(null)
  const [loops, setLoops] = useState(0)
  const [eachN, setEachN] = useState<number>(() => load('eachN', 3))
  const [eachShown, setEachShown] = useState(1)

  const media = useRef<HTMLMediaElement | null>(null)
  const lineLoop = useRef(-1)
  // "Each sentence N times": which repetition of the current line is playing, and whether it is finished.
  const eachCount = useRef(1)
  const eachDone = useRef(-1)
  // A seek we just made. iOS can report the pre-seek time once more after a seek;
  // those stale reports are ignored until the position actually lands near the target.
  const pendingSeek = useRef<{ to: number; from: number; at: number; until: number } | null>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const lastSaved = useRef(0)
  const retried = useRef(false)
  const memBlob = useRef<Blob | null>(null)
  // Listening counts. Time is credited to a line only while it plays on normally
  // (no seek, no loop jump), so skipped lines are never counted.
  const prevT = useRef<number | null>(null)
  const prevWallAt = useRef(0)
  const heardSec = useRef<Float32Array>(new Float32Array(0))
  const marks = useRef<Uint8Array>(new Uint8Array(0))
  const marked = useRef(0)
  const watchCountRef = useRef(0)
  const minuteCountsRef = useRef<number[]>([])
  const minuteBlk = useRef(0)
  const minuteSet = useRef<Set<number>>(new Set())
  const minuteHeardSec = useRef<Float32Array>(new Float32Array(0))
  const repeatRef = useRef<Repeat>('off')
  const lastCountSave = useRef(0)
  const [watchCount, setWatchCount] = useState(0)
  const [watchPct, setWatchPct] = useState(0)
  const [minuteShown, setMinuteShown] = useState({ blk: 0, count: 0, pct: 0 })
  // Playback log for diagnosing iOS audio issues: media events with time, state and rate.
  const logLines = useRef<string[]>([])
  const resumeAt = useRef<{ t: number; play: boolean } | null>(null)
  const [logOpen, setLogOpen] = useState(false)
  const [, forceLog] = useState(0)
  const log = (ev: string) => {
    const m = media.current
    const d = new Date()
    const clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`
    const st = m ? ` t=${m.currentTime.toFixed(2)} rs=${m.readyState} ns=${m.networkState} paused=${m.paused ? 1 : 0} rate=${m.playbackRate} vol=${m.volume}${m.muted ? ' MUTED' : ''}` : ''
    logLines.current.push(`${clock} ${ev}${st}`)
    if (logLines.current.length > 400) logLines.current.splice(0, logLines.current.length - 400)
  }
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null)

  useEffect(() => {
    let url = ''
    let cancelled = false
    db.items.get(id).then(async (it) => {
      if (cancelled) return
      if (!it) {
        setItem(null)
        return
      }
      // Copy the media into memory first. On iOS a Blob read from IndexedDB is backed by a
      // file that can stop being readable after an interruption or a trip to the background:
      // playback then goes silent while the clock runs, and a reload fails to read it.
      // A Blob made from bytes in memory has no such file behind it.
      let blob: Blob = it.audio
      try {
        const buf = await it.audio.arrayBuffer()
        if (buf.byteLength === 0) throw new Error('empty')
        blob = new Blob([buf], { type: it.audio.type || (isVideo(it) ? 'video/mp4' : 'audio/mp4') })
        log(`media in memory ${(buf.byteLength / 1e6).toFixed(1)} MB`)
      } catch {
        log('media: could not copy into memory, playing from storage')
      }
      if (cancelled) return
      memBlob.current = blob
      setItem(it)
      url = URL.createObjectURL(blob)
      setSrc(url)
      if (it.duration) setDur(it.duration)
      if (it.rangeA != null) setRangeA(it.rangeA)
      if (it.rangeB != null) setRangeB(it.rangeB)
    })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [id])

  useEffect(() => store('mode', mode), [mode])
  useEffect(() => store('slash', slash), [slash])
  useEffect(() => store('follow', follow), [follow])
  useEffect(() => store('repeat', repeat), [repeat])
  useEffect(() => {
    repeatRef.current = repeat
  }, [repeat])
  useEffect(() => store('eachN', eachN), [eachN])
  useEffect(() => store('smallVideo', smallVideo), [smallVideo])

  // YouTube auto-captions overlap: a line is still on screen when the next one starts.
  // For playback a line ends where the next one begins, so repeats and highlighting
  // follow one line at a time.
  const cues = useMemo(() => {
    const src = [...(item?.cues ?? [])].sort((x, y) => x.s - y.s)
    return src.map((c, i) => {
      const next = src[i + 1]
      let e = c.e
      if (next && next.s > c.s && next.s < e) e = next.s
      if (e <= c.s) e = next && next.s > c.s ? next.s : c.s + 1
      // A line cannot run past the end of the media (captions often do), or it could
      // never be heard to its end, nor looped.
      if (dur > 0 && e > dur && c.s < dur - 0.2) e = dur
      return { ...c, e }
    })
  }, [item, dur])
  const video = item ? isVideo(item) : false

  // About one-minute blocks, cut at line starts: a block holds the lines starting in its minute.
  const blocks = useMemo(() => {
    const out: { a: number; b: number; s: number; e: number }[] = []
    const lineBlock: number[] = []
    let key = -1
    cues.forEach((c, i) => {
      const k = Math.floor(c.s / BLOCK_SEC)
      if (k !== key || out.length === 0) {
        out.push({ a: i, b: i, s: c.s, e: c.e })
        key = k
      } else {
        out[out.length - 1].b = i
        out[out.length - 1].e = c.e
      }
      lineBlock[i] = out.length - 1
    })
    // A block runs until the next one starts.
    for (let k = 0; k + 1 < out.length; k++) out[k].e = out[k + 1].s
    return { list: out, lineBlock }
  }, [cues])

  // Load the saved counters once the item is in.
  useEffect(() => {
    if (!item) return
    const n = item.cues.length
    const m = new Uint8Array(n)
    if (item.watchMarks && item.watchMarks.length === n) for (let i = 0; i < n; i++) m[i] = item.watchMarks.charCodeAt(i) === 49 ? 1 : 0
    marks.current = m
    marked.current = m.reduce((x, v) => x + v, 0)
    heardSec.current = new Float32Array(n)
    minuteHeardSec.current = new Float32Array(n)
    watchCountRef.current = item.watchCount ?? 0
    minuteCountsRef.current = [...(item.minuteCounts ?? [])]
    setWatchCount(watchCountRef.current)
    setWatchPct(n ? Math.floor((marked.current / n) * 100) : 0)
  }, [item])

  // A complete range, ordered start → end.
  const range = useMemo(() => {
    if (rangeA == null || rangeB == null || !cues[rangeA] || !cues[rangeB]) return null
    const a = Math.min(rangeA, rangeB)
    const b = Math.max(rangeA, rangeB)
    return { a, b, s: cues[a].s, e: cues[b].e }
  }, [rangeA, rangeB, cues])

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
    window.setTimeout(() => setMsg(''), 3500)
  }

  const seekTo = (t: number) => {
    const m = media.current
    if (!m) return
    prevT.current = null
    pendingSeek.current = { to: t, from: m.currentTime, at: performance.now(), until: performance.now() + 1500 }
    const go = () => {
      try {
        m.currentTime = t
      } catch {
        /* not seekable yet */
      }
    }
    if (m.readyState >= 1) go()
    else m.addEventListener('loadedmetadata', go, { once: true })
  }

  const playFrom = useCallback(
    (i: number) => {
      const m = media.current
      if (!m || cues.length === 0) return
      i = Math.max(0, Math.min(cues.length - 1, i))
      log(`tap line ${i}`)
      lineLoop.current = i
      eachCount.current = 1
      eachDone.current = -1
      setEachShown(1)
      const t = cues[i].s
      setCur(i)
      if (repeatRef.current === 'minute') startMinutePass(blocks.lineBlock[i] ?? 0)
      if (needsFresh.current) {
        freshPlayAt(t)
        return
      }
      seekTo(t)
      // play() must be called inside the tap for iOS to allow sound.
      const p = m.play()
      p?.then(() => {
        if (Math.abs(m.currentTime - t) > 1) seekTo(t)
      }).catch(() => showMsg('再生できませんでした。もう一度タップしてください。'))
    },
    [cues], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // Restore the last position once the media is ready.
  useEffect(() => {
    const m = media.current
    if (!m || !item?.lastPos) return
    const restore = () => {
      try {
        m.currentTime = item.lastPos!
      } catch {
        /* ignore */
      }
      setTime(item.lastPos!)
      setCur(idxAt(item.lastPos!))
    }
    if (m.readyState >= 1) restore()
    else m.addEventListener('loadedmetadata', restore, { once: true })
  }, [src]) // eslint-disable-line react-hooks/exhaustive-deps

  // iOS home-screen apps can lose audio output when the app goes to the background:
  // the clock keeps running but nothing is heard, even after coming back.
  // When the app returns while playing, restart the output at the same position.
  // Playback carries on in the background (screen off / other apps), as before.
  // iOS can lose the audio output around that: the clock runs on with no sound, and any
  // restart that is not a direct tap gets refused. So when the app comes back while
  // playing, offer a tap that reloads the media and continues at the same position.
  const playingWhenHidden = useRef(false)
  const needsFresh = useRef(false)
  const lastBeat = useRef(-10)
  // When we (or the user) pause on purpose; any other pause comes from iOS (an interruption).
  const ownPauseAt = useRef(0)
  const lastSessionChange = useRef(0)
  const extraUrls = useRef<string[]>([])
  useEffect(() => () => extraUrls.current.forEach((u) => URL.revokeObjectURL(u)), [])

  /** Call only from a tap: reload the media from its stored bytes and play from t. */
  const freshPlayAt = (t: number) => {
    const m = media.current
    if (!m || !item) return
    log(`fresh play at ${t.toFixed(2)}`)
    const url = URL.createObjectURL(memBlob.current ?? item.audio)
    extraUrls.current.push(url)
    resumeAt.current = { t, play: false }
    prevT.current = null
    ownPauseAt.current = performance.now()
    m.src = url
    // play() inside the same tap keeps iOS's permission; the seek happens once metadata arrives.
    const p = m.play()
    needsFresh.current = false
    p?.then(() => setNeedsTap(false)).catch(() => {
      needsFresh.current = true
      log('fresh play: play() refused')
      showMsg('再生できませんでした。アプリを一度終了して開き直してください。')
    })
  }

  // Safari's Audio Session API: mark this as media playback, and watch for interruptions.
  // After an interruption iOS can leave the media clock running with no sound and no event
  // on the element; a restart then has to come from a tap.
  useEffect(() => {
    type AudioSessionLike = { type: string; state?: string; addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void }
    const as = (navigator as unknown as { audioSession?: AudioSessionLike }).audioSession
    if (!as) {
      log('audioSession: not supported')
      return
    }
    try {
      as.type = 'playback'
    } catch {
      /* ignore */
    }
    log(`audioSession type=${as.type} state=${as.state ?? '?'}`)
    let wasInterrupted = false
    const onState = () => {
      const m = media.current
      lastSessionChange.current = performance.now()
      log(`audioSession state=${as.state}`)
      if (as.state === 'interrupted') wasInterrupted = true
      else if (wasInterrupted) {
        wasInterrupted = false
        if (m && !m.paused) {
          setNeedsTap(true)
          window.setTimeout(() => setNeedsTap(false), 30000)
        } else needsFresh.current = true
      }
    }
    as.addEventListener?.('statechange', onState)
    return () => as.removeEventListener?.('statechange', onState)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onVis = () => {
      const m = media.current
      log(`app ${document.visibilityState}`)
      if (document.visibilityState === 'hidden') {
        playingWhenHidden.current = !!m && !m.paused
      } else if (playingWhenHidden.current) {
        playingWhenHidden.current = false
        if (m && !m.paused) {
          setNeedsTap(true)
          // If the sound is fine the offer just goes away again.
          window.setTimeout(() => setNeedsTap(false), 20000)
        }
        else needsFresh.current = true
      }
    }
    const onPageShow = () => log('pageshow')
    const onPageHide = () => log('pagehide')
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Reload the media from the stored bytes and carry on at the same position.
  // On iOS this restarts the audio output when the clock runs on but no sound comes out.
  const reloadMedia = () => {
    const m = media.current
    if (!m || !item) return
    log('reload media')
    setLogOpen(false)
    setMenuOpen(false)
    freshPlayAt(m.currentTime)
  }

  // Whole-track repeat uses the element's own loop flag.
  useEffect(() => {
    if (media.current) media.current.loop = repeat === 'all'
  }, [repeat, src])

  const saveCounts = () => {
    let str = ''
    for (let i = 0; i < marks.current.length; i++) str += marks.current[i] ? '1' : '0'
    db.items
      .update(id, { watchCount: watchCountRef.current, watchMarks: str, minuteCounts: minuteCountsRef.current })
      .catch(() => {})
  }

  const showMinute = (blk: number) => {
    const B = blocks.list[blk]
    const size = B ? B.b - B.a + 1 : 1
    setMinuteShown({ blk, count: minuteCountsRef.current[blk] ?? 0, pct: Math.floor((minuteSet.current.size / size) * 100) })
  }

  const startMinutePass = (blk: number) => {
    minuteBlk.current = blk
    minuteSet.current = new Set()
    minuteHeardSec.current = new Float32Array(cues.length)
    showMinute(blk)
  }

  // Credit d seconds of normal playback ending at time t to the line being played.
  // Credit the stretch [from, to] of normal playback to every line it overlaps,
  // so short lines are not missed between sparse time reports.
  const credit = (from: number, to: number) => {
    let i = Math.max(0, idxAt(from))
    for (; i < cues.length && cues[i].s < to; i++) {
      const c = cues[i]
      const ov = Math.min(to, c.e) - Math.max(from, c.s)
      if (ov <= 0) continue
      const len = c.e - c.s
      const need = Math.min(len * HEARD_SHARE, Math.max(0.05, len - 0.3))
      heardSec.current[i] += ov
      if (!marks.current[i] && heardSec.current[i] >= need) {
        marks.current[i] = 1
        marked.current += 1
        const n = marks.current.length
        if (marked.current >= n) {
          // Every line heard: one more time through the whole item.
          watchCountRef.current += 1
          marks.current.fill(0)
          heardSec.current.fill(0)
          marked.current = 0
          setWatchCount(watchCountRef.current)
          log(`whole listen #${watchCountRef.current}`)
          showMsg(`全体を通して${watchCountRef.current}回聞きました。`)
          saveCounts()
        }
        setWatchPct(Math.floor((marked.current / n) * 100))
      }
      if (repeatRef.current === 'minute' && blocks.lineBlock[i] === minuteBlk.current) {
        minuteHeardSec.current[i] += ov
        if (!minuteSet.current.has(i) && minuteHeardSec.current[i] >= need) {
          minuteSet.current.add(i)
          showMinute(minuteBlk.current)
        }
      }
    }
  }

  // Jump back inside the media for a repeat, remembering the target so stale reports are skipped.
  const loopTo = (t: number) => {
    const m = media.current
    if (!m) return
    prevT.current = null
    pendingSeek.current = { to: t, from: m.currentTime, at: performance.now(), until: performance.now() + 1500 }
    log(`loop→${t.toFixed(2)} (${repeat})`)
    const ended = m.ended
    m.currentTime = t
    if (ended) m.play().catch(() => showMsg('再生ボタンを押すと続きを再生します。'))
  }

  // A line "ends" slightly before its end time, so the check runs before idxAt() moves on to the next line.
  const END_EPS = 0.08

  const onTime = () => {
    const m = media.current!
    const t = m.currentTime
    // While freshly loaded media waits to be moved to its position, its 0:00 is not real.
    if (resumeAt.current) return
    if (Math.abs(t - lastBeat.current) >= 5) {
      lastBeat.current = t
      log('tick')
    }
    const ps = pendingSeek.current
    if (ps) {
      if (m.seeking) return
      // Landed once the reported time is nearer the target than the position we left
      // (a stale report repeats the old position, however short the line is).
      // A seek to (almost) where we already were has nothing stale to tell apart.
      const landed = Math.abs(ps.to - ps.from) < 0.3 || Math.abs(t - ps.to) + 0.02 < Math.abs(t - ps.from)
      if (landed || performance.now() > ps.until) pendingSeek.current = null
      else return
      if (landed) {
        // Count from the seek target: with the screen off the first report can come seconds later.
        prevT.current = ps.to
        prevWallAt.current = ps.at
      }
    }
    const prev = prevT.current
    const now = performance.now()
    const prevWall = prevWallAt.current
    prevT.current = t
    prevWallAt.current = now
    if (prev != null && (!m.paused || m.ended)) {
      const d = t - prev
      // Normal progress = the media moved about as far as the clock did (at the current speed).
      // With the screen off iOS reports rarely, so a big step can still be real listening;
      // Media never plays faster than the clock; moving further than that is a seek.
      // (Moving less is fine: loading or a stall after a seek.)
      const expected = ((now - prevWall) / 1000) * m.playbackRate
      if (d > 0 && d <= expected * 1.15 + 0.6) credit(prev, t)
      else if (d > 0) log(`not counted: moved ${d.toFixed(2)}s in ${expected.toFixed(2)}s`)
    }
    const live = !m.paused || m.ended
    // Near the very end of the media, loop a little early: the media may stop before the next report.
    const endEps = (e: number) => (dur > 0 && e >= dur - 0.05 ? 0.35 : END_EPS)
    if (repeat === 'minute' && live) {
      const B = blocks.list[minuteBlk.current]
      if (B && t >= B.e - endEps(B.e)) {
        let full = true
        for (let k = B.a; k <= B.b; k++) if (!minuteSet.current.has(k)) full = false
        if (full) {
          minuteCountsRef.current[minuteBlk.current] = (minuteCountsRef.current[minuteBlk.current] ?? 0) + 1
          saveCounts()
        }
        log(`minute block ${minuteBlk.current + 1}: ${full ? 'counted' : `not counted, heard ${minuteSet.current.size}/${B.b - B.a + 1}`}`)
        startMinutePass(minuteBlk.current)
        loopTo(B.s)
        return
      }
    }
    if (repeat === 'line' && lineLoop.current >= 0 && cues[lineLoop.current] && t >= cues[lineLoop.current].e - endEps(cues[lineLoop.current].e)) {
      loopTo(cues[lineLoop.current].s)
      return
    }
    if (repeat === 'each' && live) {
      const li = lineLoop.current
      const c = cues[li]
      if (c && eachDone.current !== li && t >= c.e - endEps(c.e)) {
        if (eachCount.current < eachN) {
          eachCount.current += 1
          setEachShown(eachCount.current)
          loopTo(c.s)
          return
        }
        // Played N times: let it run on into the next line.
        eachDone.current = li
      }
    }
    if (repeat === 'range' && range && live && t >= range.e - endEps(range.e)) {
      loopTo(range.s)
      setLoops((n) => n + 1)
      return
    }
    setTime(t)
    const i = idxAt(t)
    if (i !== cur) {
      setCur(i)
      if (repeat !== 'line') lineLoop.current = i
      if (repeat === 'minute' && i >= 0 && blocks.lineBlock[i] !== minuteBlk.current) startMinutePass(blocks.lineBlock[i])
      if (i !== eachDone.current) {
        eachDone.current = -1
        eachCount.current = 1
        setEachShown(1)
      }
    }
    if (Math.abs(t - lastSaved.current) > 5) {
      lastSaved.current = t
      db.items.update(id, { lastPos: t }).catch(() => {})
    }
    if (performance.now() - lastCountSave.current > 10000) {
      lastCountSave.current = performance.now()
      saveCounts()
    }
  }

  // Keep the current line in view while playing.
  useEffect(() => {
    if (!follow || cur < 0) return
    const el = listRef.current?.querySelector<HTMLElement>(`[data-i="${cur}"]`)
    if (!el) return
    const b = el.getBoundingClientRect()
    const top = video ? (smallVideo ? 200 : 360) : 120
    if (b.top < top || b.bottom > window.innerHeight - 190) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [cur, follow, video, smallVideo])

  // Lock screen / AirPods controls.
  useEffect(() => {
    const ms = navigator.mediaSession
    if (!ms || !item) return
    try {
      ms.metadata = new MediaMetadata({ title: item.title, artist: 'Chunk Reader' })
      ms.setActionHandler('play', () => media.current?.play())
      ms.setActionHandler('pause', () => {
        ownPauseAt.current = performance.now()
        media.current?.pause()
      })
      ms.setActionHandler('previoustrack', () => playFrom(idxAt(media.current?.currentTime ?? 0) - 1))
      ms.setActionHandler('nexttrack', () => playFrom(idxAt(media.current?.currentTime ?? 0) + 1))
    } catch {
      /* not supported */
    }
  }, [item, playFrom, idxAt])

  const saveRange = (a: number | null, b: number | null) => {
    setRangeA(a)
    setRangeB(b)
    setLoops(0)
    db.items.update(id, { rangeA: a ?? undefined, rangeB: b ?? undefined }).catch(() => {})
  }

  // Long-press a line: first sets A, second sets B, a third starts a new range.
  const markRange = (i: number) => {
    if (rangeA == null || rangeB != null) {
      saveRange(i, null)
      showMsg('始点（A）を設定しました。終点にしたい行を長押ししてください。')
    } else {
      saveRange(rangeA, i)
      setRepeat('range')
      const a = Math.min(rangeA, i)
      showMsg(`区間を設定しました（${Math.abs(i - rangeA) + 1}行）。`)
      playFrom(a)
    }
  }

  const clearRange = () => {
    saveRange(null, null)
    if (repeat === 'range') setRepeat('off')
  }

  const onPressStart = (i: number, e: React.PointerEvent) => {
    if (press.current) window.clearTimeout(press.current.timer)
    const state = { x: e.clientX, y: e.clientY, fired: false, timer: 0 }
    state.timer = window.setTimeout(() => {
      state.fired = true
      markRange(i)
    }, LONG_PRESS_MS)
    press.current = state
  }
  const onPressMove = (e: React.PointerEvent) => {
    const p = press.current
    if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) {
      window.clearTimeout(p.timer)
      press.current = null
    }
  }
  const onPressEnd = () => {
    const p = press.current
    if (p && !p.fired) window.clearTimeout(p.timer)
  }

  const onRowTap = (i: number, target: HTMLElement) => {
    if (press.current?.fired) {
      press.current = null
      return
    }
    press.current = null
    if (mode === 'hide' && target.closest('.ja') && !shown.has(i)) {
      setShown(new Set(shown).add(i))
      return
    }
    playFrom(i)
  }

  const chooseRepeat = (r: Repeat) => {
    setRepeat(r)
    setLoops(0)
    const m = media.current
    if (r === 'line' || r === 'each') lineLoop.current = Math.max(0, idxAt(m?.currentTime ?? 0))
    if (r === 'each') {
      eachCount.current = 1
      eachDone.current = -1
      setEachShown(1)
    }
    if (r === 'range' && !range) showMsg('行を長押しして、区間の始点（A）を決めてください。')
    if (r === 'minute') {
      repeatRef.current = 'minute'
      const i = Math.max(0, idxAt(m?.currentTime ?? 0))
      startMinutePass(blocks.lineBlock[i] ?? 0)
    }
  }
  const cycleRate = () => {
    const n = (rateIdx + 1) % RATES.length
    setRateIdx(n)
    if (media.current) media.current.playbackRate = RATES[n][0]
  }
  const togglePlay = () => {
    const m = media.current
    if (!m) return
    if (m.paused) {
      if (needsFresh.current) return freshPlayAt(m.currentTime)
      if (repeat === 'range' && range && (m.currentTime < range.s || m.currentTime >= range.e)) playFrom(range.a)
      else if (cur < 0) playFrom(0)
      else m.play().catch(() => showMsg('再生できませんでした。'))
    } else {
      ownPauseAt.current = performance.now()
      m.pause()
    }
  }
  const back = () => {
    const m = media.current
    if (!m) return
    const i = idxAt(m.currentTime)
    playFrom(i >= 0 && m.currentTime - cues[i].s > 1.5 ? i : i - 1)
  }

  const q = query.trim().toLowerCase()
  const visible = useMemo(
    () => cues.map((c, i) => ({ c, i })).filter(({ c }) => !q || c.en.toLowerCase().includes(q) || c.ja.toLowerCase().includes(q)),
    [cues, q],
  )

  if (item === undefined) return <div className="page" />
  if (item === null)
    return (
      <div className="page">
        <button className="back" onClick={onBack}>‹ 再生リスト</button>
        <p className="empty-state">この動画は見つかりませんでした。削除された可能性があります。</p>
      </div>
    )

  const mediaProps = {
    src,
    preload: 'auto' as const,
    onTimeUpdate: onTime,
    onPlay: () => {
      log('play')
      setPlaying(true)
    },
    onPlaying: () => log('playing'),
    onWaiting: () => log('waiting'),
    onStalled: () => log('stalled'),
    onSuspend: () => log('suspend'),
    onSeeking: () => log('seeking'),
    onSeeked: () => log('seeked'),
    onRateChange: () => log('ratechange'),
    onVolumeChange: () => log('volumechange'),
    onEmptied: () => log('emptied'),
    onAbort: () => log('abort'),
    onEnded: () => {
      log('ended')
      // The last time report before the end can be skipped (e.g. screen off): settle the end here.
      onTime()
    },
    onPause: () => {
      const m = media.current
      const own = performance.now() - ownPauseAt.current < 1500
      const ended = !!m && (m.ended || (isFinite(m.duration) && m.currentTime >= m.duration - 0.3))
      log(own ? 'pause' : 'pause (by iOS)')
      if (!own && !ended) {
        // iOS stopped us (navigation prompt, call, Siri, another app's audio...).
        // Its audio output may be broken now, so the next play reloads the media.
        needsFresh.current = true
        showMsg('iPhoneの割り込みで一時停止しました。再生ボタンで続きから再生できます。')
      }
      setPlaying(false)
      saveCounts()
      if (media.current) db.items.update(id, { lastPos: media.current.currentTime }).catch(() => {})
    },
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const el = e.currentTarget
      const d = el.duration
      log('loadedmetadata')
      if (isFinite(d)) setDur(d)
      el.loop = repeat === 'all'
      el.playbackRate = RATES[rateIdx][0]
      const r = resumeAt.current
      if (r) {
        resumeAt.current = null
        try {
          el.currentTime = r.t
        } catch {
          /* ignore */
        }
        if (r.play) el.play().catch(() => showMsg('読み込み直しました。再生ボタンを押してください。'))
      }
    },
    onError: () => {
      log(`error code=${media.current?.error?.code ?? '?'}`)
      // First failure: rebuild the media from its stored bytes with an alternative type and try again.
      if (retried.current || !item) {
        showMsg('音声を読み込めませんでした。この動画を削除して、もう一度取り込んでください。')
        return
      }
      retried.current = true
      const alt = video ? 'video/mp4' : item.audio.type === 'audio/mp4' ? 'audio/x-m4a' : item.audio.type || 'audio/mp4'
      ;(memBlob.current ?? item.audio)
        .arrayBuffer()
        .then((buf) => {
          if (buf.byteLength === 0) throw new Error('empty')
          const url = URL.createObjectURL(new Blob([buf], { type: alt }))
          setSrc((old) => {
            if (old) URL.revokeObjectURL(old)
            return url
          })
        })
        .catch(() => showMsg('音声を読み込めませんでした。アプリを一度終了して開き直してください。直らなければ、この動画を取り込み直してください。'))
    },
  }

  const pendingA = rangeA != null && rangeB == null ? rangeA : null
  const pct = (t: number) => (dur ? `${Math.min(100, Math.max(0, (t / dur) * 100))}%` : '0%')

  return (
    <div className={`page reader mode-${mode}${slash ? '' : ' noslash'}${video ? ' has-video' : ''}`}>
      <header className="reader-head">
        <button className="back" onClick={onBack}>‹ 再生リスト</button>
        <h1>{item.title}</h1>
        <p className="listen-stats" aria-live="polite">
          通し <strong>{watchCount}</strong>回 ・ 今回 {watchPct}%
        </p>
        {!video && (
          <p className="sub">
            行をタップで再生、長押しで区間リピートを設定できます。
            {item.source && (
              <>
                {' '}
                <a href={item.source} target="_blank" rel="noopener noreferrer">YouTubeで見る</a>
              </>
            )}
          </p>
        )}
      </header>

      <div className="sticky-top">
        {video && (
          <div className={`video-wrap${smallVideo ? ' small' : ''}`}>
            <video ref={(el) => { media.current = el }} playsInline {...mediaProps} />
            <button className="video-size" aria-label={smallVideo ? '映像を大きくする' : '映像を小さくする'} onClick={() => setSmallVideo(!smallVideo)}>
              {smallVideo ? Icon.grow : Icon.shrink}
            </button>
          </div>
        )}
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
          <button className="icon-btn" aria-label="検索" aria-pressed={searchOpen} onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) setQuery('') }}>
            {Icon.search}
          </button>
          <div className="menu-anchor">
            <button className="icon-btn" aria-label="表示の設定" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
              {Icon.more}
            </button>
            {menuOpen && (
              <div className="menu" role="menu">
                <label className="menu-row">
                  <input type="checkbox" checked={slash} onChange={(e) => setSlash(e.target.checked)} />
                  ／で区切りを表示
                </label>
                <label className="menu-row">
                  <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
                  再生中の行に自動スクロール
                </label>
                <button className="menu-row menu-btn" onClick={reloadMedia}>音が出ないときに読み込み直す</button>
                <button className="menu-row menu-btn" onClick={() => { setLogOpen(true); setMenuOpen(false); forceLog((n) => n + 1) }}>再生ログを見る</button>
                <div className="menu-row menu-version">バージョン {__APP_VERSION__}</div>
                {item.source && (
                  <a className="menu-row" href={item.source} target="_blank" rel="noopener noreferrer">YouTubeで見る</a>
                )}
              </div>
            )}
          </div>
          {searchOpen && (
            <input className="find" type="search" autoFocus placeholder="英語・日本語で検索" aria-label="検索" value={query} onChange={(e) => setQuery(e.target.value)} />
          )}
        </div>
      </div>

      <ol className="rows" ref={listRef}>
        {visible.map(({ c, i }) => {
          const inRange = range != null && i >= range.a && i <= range.b
          const cls = ['row', i === cur ? 'now' : '', inRange ? 'in-range' : '', inRange && i === range!.a ? 'range-first' : '', inRange && i === range!.b ? 'range-last' : '', pendingA === i ? 'pending-a' : '']
            .filter(Boolean)
            .join(' ')
          return (
            <li key={i} data-i={i} className={cls}>
              {inRange && i === range!.a && (
                <div className="range-cap top">
                  <span className="ab">A</span>
                  <span>{repeat === 'range' ? `区間リピート中${loops > 0 ? ` ・ ${loops + 1}回目` : ''}` : '区間（リピートは「区間」を選ぶと有効）'}</span>
                  <button className="range-clear" onClick={(e) => { e.stopPropagation(); clearRange() }}>解除</button>
                </div>
              )}
              {pendingA === i && (
                <div className="range-cap top">
                  <span className="ab">A</span>
                  <span>終点にしたい行を長押し</span>
                  <button className="range-clear" onClick={(e) => { e.stopPropagation(); clearRange() }}>取消</button>
                </div>
              )}
              <div
                className="row-body"
                tabIndex={0}
                role="button"
                aria-label={`${fmt(c.s)}から再生。長押しで区間を設定`}
                onClick={(e) => onRowTap(i, e.target as HTMLElement)}
                onPointerDown={(e) => onPressStart(i, e)}
                onPointerMove={onPressMove}
                onPointerUp={onPressEnd}
                onPointerCancel={onPressEnd}
                onContextMenu={(e) => e.preventDefault()}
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
              </div>
              {inRange && i === range!.b && (
                <div className="range-cap bottom">
                  <span className="ab">B</span>
                  <span>
                    {fmt(range!.s)} → {fmt(range!.e)} ・ {range!.b - range!.a + 1}行
                  </span>
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {visible.length === 0 && <p className="empty-state">一致する字幕はありません。</p>}

      <div className="dock">
        <div className="dock-in">
          <div className="seek">
            {range && <div className="seek-range" style={{ left: pct(range.s), width: `calc(${pct(range.e)} - ${pct(range.s)})` }} />}
            <input
              type="range"
              min={0}
              max={1000}
              value={dur ? Math.round((time / dur) * 1000) : 0}
              aria-label="再生位置"
              onChange={(e) => {
                const m = media.current
                if (!m || !dur) return
                prevT.current = null
                m.currentTime = (Number(e.target.value) / 1000) * dur
                lineLoop.current = idxAt(m.currentTime)
              }}
            />
          </div>
          <div className="times">
            <span>{fmt(time)}</span>
            <span>{fmt(dur)}</span>
          </div>
          <div className="transport">
            <button className="round" aria-label="前の行" onClick={back}>{Icon.prev}</button>
            <button className="round big" aria-label={playing ? '一時停止' : '再生'} onClick={togglePlay}>{playing ? Icon.pause : Icon.play}</button>
            <button className="round" aria-label="次の行" onClick={() => playFrom(idxAt(media.current?.currentTime ?? 0) + 1)}>{Icon.next}</button>
          </div>
          <div className="dock-row">
            <div className="seg repeat" role="group" aria-label="リピート">
              {REPEATS.map(([r, label]) => (
                <button key={r} aria-pressed={repeat === r} className={r === 'range' ? 'range-btn' : ''} onClick={() => chooseRepeat(r)}>
                  {label}
                </button>
              ))}
            </div>
            <button className="btn rate" onClick={cycleRate}>{RATES[rateIdx][1]}</button>
          </div>
          {repeat === 'minute' && blocks.list.length > 0 && (
            <div className="minute-row">
              <button
                className="round small"
                aria-label="前の1分"
                disabled={minuteShown.blk <= 0}
                onClick={() => playFrom(blocks.list[Math.max(0, minuteShown.blk - 1)].a)}
              >
                ‹
              </button>
              <div className="minute-info">
                <span className="minute-span">
                  {fmt(blocks.list[minuteShown.blk]?.s)}–{fmt(blocks.list[minuteShown.blk]?.e)}
                  <span className="minute-of"> （{minuteShown.blk + 1}/{blocks.list.length}）</span>
                </span>
                <span className="minute-count">
                  この区間 <strong>{minuteShown.count}</strong>回 ・ 今回 {minuteShown.pct}%
                </span>
              </div>
              <button
                className="round small"
                aria-label="次の1分"
                disabled={minuteShown.blk >= blocks.list.length - 1}
                onClick={() => playFrom(blocks.list[Math.min(blocks.list.length - 1, minuteShown.blk + 1)].a)}
              >
                ›
              </button>
            </div>
          )}
          {repeat === 'each' && (
            <div className="each-row">
              <span>1文を</span>
              <div className="seg each-n" role="group" aria-label="繰り返す回数">
                {EACH_COUNTS.map((n) => (
                  <button key={n} aria-pressed={eachN === n} onClick={() => setEachN(n)}>
                    {n}回
                  </button>
                ))}
              </div>
              <span className="each-progress" aria-live="polite">
                {eachShown}/{eachN}回目
              </span>
            </div>
          )}
          {needsTap && (
            <button
              className="btn primary resume-btn"
              onClick={() => {
                const m = media.current
                if (!m) return
                log('resume tap')
                freshPlayAt(m.currentTime)
              }}
            >
              音が出ないときはタップ（続きから再生）
            </button>
          )}
          <p className="hint">
            {msg ||
              (repeat === 'each'
                ? `各文を${eachN}回ずつ再生してから、次の文に進みます`
                : repeat === 'minute'
                  ? '約1分ごとの区間を繰り返します。区間を最後まで聞くと1回と数えます'
                  : '行を長押しで A（始点）→ もう一度長押しで B（終点）')}
          </p>
        </div>
      </div>

      {logOpen && (
        <div className="sheet-backdrop" onClick={() => setLogOpen(false)}>
          <div className="sheet log-sheet" role="dialog" aria-modal="true" aria-labelledby="log-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="log-title">再生ログ</h2>
            <p className="log-help">音が止まったら、このログをコピーしてClaudeに送ってください。</p>
            <textarea id="log-text" className="log-text" readOnly value={`version ${__APP_VERSION__}\n${navigator.userAgent}\n${logLines.current.join('\n')}`} />
            <div className="sheet-actions">
              <button className="btn" onClick={reloadMedia}>音声を読み込み直す</button>
              <button
                className="btn primary"
                onClick={() => {
                  const text = (document.getElementById('log-text') as HTMLTextAreaElement).value
                  navigator.clipboard
                    ?.writeText(text)
                    .then(() => showMsg('ログをコピーしました。'))
                    .catch(() => {
                      const ta = document.getElementById('log-text') as HTMLTextAreaElement
                      ta.select()
                    })
                }}
              >
                コピー
              </button>
            </div>
          </div>
        </div>
      )}

      {!video && <audio ref={(el) => { media.current = el }} {...mediaProps} />}
    </div>
  )
}
