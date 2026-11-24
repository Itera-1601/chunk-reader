# Chunk Reader

英日チャンク対訳を見ながら、行ごとに音声を再生できるPWA。

- 再生リスト：取り込んだ動画（音声＋英日字幕）の一覧
- リーダー：行をタップするとその位置から再生、1行リピート、速度変更、訳の表示切り替え
- データ（音声・字幕）は端末内のIndexedDBにのみ保存。オフラインで動作

## 取り込むファイル
- 音声：.m4a / .mp3 / .mp4
- 字幕：英日2段の .srt（各ブロックの1行目が英語、2行目以降が日本語。チャンクは ` / ` 区切り）

## 開発
```
npm ci
npm run dev
```
GitHub Pagesへは `main` へのpushで自動公開（`.github/workflows/deploy.yml`）。

## まとめファイル（.chunk）
音声と英日台本を1つにしたファイル。アプリの「＋ 追加」で選ぶだけで取り込める（複数可）。

作り方：
```
python3 tools/make_chunk.py --title "タイトル" --srt 英日字幕.srt --audio 音声.m4a --source https://youtu.be/xxxx -o out.chunk
```
形式：`CHNK1\n` + JSONヘッダ長(uint32 BE) + JSON（title, source, audioType, cues）+ 音声バイト列
