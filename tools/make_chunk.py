#!/usr/bin/env python3
"""Build a .chunk file (title + English/Japanese cues + audio) for Chunk Reader.

usage: make_chunk.py --title T --srt bilingual.srt --audio in.m4a [--source URL] [--video] -o out.chunk
The audio is re-encoded to 64 kbps mono AAC with ffmpeg to keep files small.
With --video the input keeps its picture, re-encoded to 360p H.264 (the reader then shows it).
"""
import argparse, json, re, struct, subprocess, tempfile, os

TIME = re.compile(r"(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})")

def sec(h, m, s, ms): return int(h) * 3600 + int(m) * 60 + int(s) + int(ms.ljust(3, "0")) / 1000

def parse_srt(text):
    cues = []
    for block in re.split(r"\n\s*\n", text.replace("\r", "").lstrip("﻿")):
        lines = [l for l in block.split("\n") if l.strip()]
        ti = next((i for i, l in enumerate(lines) if TIME.search(l)), None)
        if ti is None: continue
        m = TIME.search(lines[ti]).groups()
        txt = [re.sub(r"<[^>]+>", "", l).strip() for l in lines[ti + 1:]]
        txt = [t for t in txt if t]
        if not txt: continue
        cues.append({"s": round(sec(*m[:4]), 3), "e": round(sec(*m[4:]), 3), "en": txt[0], "ja": " ".join(txt[1:])})
    return sorted(cues, key=lambda c: c["s"])

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--title", required=True); ap.add_argument("--srt", required=True)
    ap.add_argument("--audio", required=True); ap.add_argument("--source"); ap.add_argument("--video", action="store_true"); ap.add_argument("-o", "--out", required=True)
    a = ap.parse_args()
    cues = parse_srt(open(a.srt, encoding="utf-8").read())
    with tempfile.TemporaryDirectory() as d:
        if a.video:
            enc = os.path.join(d, "v.mp4")
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", a.audio, "-vf", "scale=-2:'min(360,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-pix_fmt", "yuv420p",
                            "-c:a", "aac", "-ac", "1", "-b:a", "64k", "-movflags", "+faststart", enc], check=True)
        else:
            enc = os.path.join(d, "a.m4a")
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", a.audio, "-vn", "-ac", "1", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", enc], check=True)
        audio = open(enc, "rb").read()
    meta = {"title": a.title, "audioType": "video/mp4" if a.video else "audio/mp4", "cues": cues}
    if a.source: meta["source"] = a.source
    head = json.dumps(meta, ensure_ascii=False).encode()
    with open(a.out, "wb") as f:
        f.write(b"CHNK1\n"); f.write(struct.pack(">I", len(head))); f.write(head); f.write(audio)
    print(f"{a.out}: {len(cues)} cues, {len(audio)/1e6:.1f} MB {'video' if a.video else 'audio'}")

if __name__ == "__main__":
    main()
