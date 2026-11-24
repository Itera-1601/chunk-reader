import type { Cue } from './db'

const TIME = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/

function sec(h: string, m: string, s: string, ms: string): number {
  return +h * 3600 + +m * 60 + +s + +ms.padEnd(3, '0') / 1000
}

function clean(line: string): string {
  // Drop simple tags such as <font color="..."> that burned-in variants carry.
  return line.replace(/<[^>]+>/g, '').trim()
}

/**
 * Parses the bilingual SRT this project produces: in each block the first text
 * line is English (chunks split by " / ") and the following lines are Japanese.
 * A plain English SRT also works; its cues simply have no translation.
 */
export function parseSrt(text: string): Cue[] {
  const blocks = text.replace(/\r/g, '').replace(/^﻿/, '').split(/\n\s*\n/)
  const cues: Cue[] = []
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '')
    const ti = lines.findIndex((l) => TIME.test(l))
    if (ti < 0) continue
    const m = lines[ti].match(TIME)!
    const textLines = lines.slice(ti + 1).map(clean).filter(Boolean)
    if (textLines.length === 0) continue
    cues.push({
      s: sec(m[1], m[2], m[3], m[4]),
      e: sec(m[5], m[6], m[7], m[8]),
      en: textLines[0],
      ja: textLines.slice(1).join(' '),
    })
  }
  cues.sort((a, b) => a.s - b.s)
  return cues
}

export function fmt(t: number | undefined): string {
  const v = Math.max(0, Math.floor(t || 0))
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`
}
