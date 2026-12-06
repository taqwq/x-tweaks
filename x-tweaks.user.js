// ==UserScript==
// @name         X Tweaks
// @namespace    taq.x-one-tap-block
// @version      1.7
// @description  タイムラインの各ポストに🚫ボタンを追加。1タップでブロック（メニュー→ブロック→確認 を自動で踏む）。GIF付きのポストには1タップで.gif保存するボタンも出す。しおりのボタンでポストをナレッジ用に保存する（ダウンロードに x-inbox-ID.json を落とす）
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://raw.githubusercontent.com/taqwq/x-tweaks/main/x-tweaks.user.js
// @downloadURL  https://raw.githubusercontent.com/taqwq/x-tweaks/main/x-tweaks.user.js
// ==/UserScript==

(() => {
  'use strict';

  const BTN_CLASS = 'otb-btn';
  const BUSY_CLASS = 'otb-busy';
  const GIF_CLASS = 'otb-gif';
  const KEEP_CLASS = 'otb-keep';

  // GIF変換の設定：幅の上限、1コマの長さ（1/100秒）、コマ数の上限
  const GIF_MAX_W = 480;
  const GIF_DELAY_CS = 7; // 約14fps
  const GIF_MAX_FRAMES = 400;

  // 処理中はメニューと確認ダイアログを透明化して「1タップ」に見せる
  const style = document.createElement('style');
  style.textContent = `
    /* Xの「…」「Grok」と同じ寸法：アイコン18.75px、隣との間隔8px、ホバー円は疑似要素で外側に広げる */
    .${BTN_CLASS} {
      position: relative; display: flex; align-items: center; justify-content: center;
      width: 18.75px; height: 20px; margin: 0 8px 0 0; padding: 0;
      background: none; border: none; outline: none; cursor: pointer;
      color: rgb(113, 118, 123); transition: color .2s;
    }
    .${BTN_CLASS}::before {
      content: ''; position: absolute; inset: -8px; border-radius: 9999px;
      background-color: transparent; transition: background-color .2s;
    }
    .${BTN_CLASS} svg { width: 18.75px; height: 18.75px; position: relative; }
    .${BTN_CLASS}:hover { color: rgb(244, 33, 46); }
    .${BTN_CLASS}:hover::before { background-color: rgba(244, 33, 46, .1); }
    .${BTN_CLASS}:focus-visible::before { box-shadow: 0 0 0 2px rgba(244, 33, 46, .5); }
    .${BTN_CLASS}[data-state="warn"] { color: rgb(255, 212, 0); }
    .${GIF_CLASS}:hover { color: rgb(29, 155, 240); }
    .${GIF_CLASS}:hover::before { background-color: rgba(29, 155, 240, .1); }
    .${GIF_CLASS}:focus-visible::before { box-shadow: 0 0 0 2px rgba(29, 155, 240, .5); }
    .${GIF_CLASS}[data-state="busy"] { color: rgb(29, 155, 240); animation: otb-pulse 1s ease-in-out infinite; cursor: progress; }
    @keyframes otb-pulse { 50% { opacity: .35; } }
    .${KEEP_CLASS}:hover { color: rgb(0, 186, 124); }
    .${KEEP_CLASS}:hover::before { background-color: rgba(0, 186, 124, .1); }
    .${KEEP_CLASS}:focus-visible::before { box-shadow: 0 0 0 2px rgba(0, 186, 124, .5); }
    .${KEEP_CLASS}[data-state="done"] { color: rgb(0, 186, 124); }
    body.${BUSY_CLASS} [role="menu"],
    body.${BUSY_CLASS} [data-testid="Dropdown"],
    body.${BUSY_CLASS} [role="alertdialog"],
    body.${BUSY_CLASS} [data-testid="sheetDialog"],
    body.${BUSY_CLASS} [data-testid="mask"] { opacity: 0 !important; }
  `;
  document.head.appendChild(style);

  // 禁止アイコン（線の太さをXの他アイコンに合わせる。innerHTMLはTrusted Typesで弾かれ得るのでDOMで組み立てる）
  function makeIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({
      viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round',
    })) svg.setAttribute(k, v);
    const circle = document.createElementNS(NS, 'circle');
    circle.setAttribute('cx', '12'); circle.setAttribute('cy', '12'); circle.setAttribute('r', '8.25');
    const slash = document.createElementNS(NS, 'path');
    slash.setAttribute('d', 'M6.2 6.2l11.6 11.6');
    svg.append(circle, slash);
    return svg;
  }

  // 保存アイコン（下向き矢印＋受け皿）
  function makeGifIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({
      viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    })) svg.setAttribute(k, v);
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M12 3.75v11.5M7.25 10.5L12 15.25l4.75-4.75M4.25 16.5v2.25c0 .83.67 1.5 1.5 1.5h12.5c.83 0 1.5-.67 1.5-1.5V16.5');
    svg.append(path);
    return svg;
  }

  // 保存アイコン（しおり＋足す印）
  function makeKeepIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({
      viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none',
      stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    })) svg.setAttribute(k, v);
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M6.25 4.75c0-.55.45-1 1-1h9.5c.55 0 1 .45 1 1v15.5L12 16.5l-5.75 3.75V4.75zM12 7.5v5.5M9.25 10.25h5.5');
    svg.append(path);
    return svg;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(fn, timeout = 2500) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(40);
    }
    return null;
  }

  function findBlockMenuItem() {
    const byId = document.querySelector('[role="menu"] [data-testid="block"]');
    if (byId) return byId;
    // フォールバック: 文言で探す（「ブロック解除」「Unblock」は除外）
    return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((el) => {
      const t = el.textContent || '';
      return (/ブロック/.test(t) && !/解除/.test(t)) || (/^Block @/.test(t.trim()));
    }) || null;
  }

  function abort() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.body.classList.remove(BUSY_CLASS);
  }

  async function blockFromTweet(article, btn) {
    const caret = article.querySelector('[data-testid="caret"]');
    if (!caret) return;

    btn.disabled = true;
    document.body.classList.add(BUSY_CLASS);
    try {
      caret.click();

      const item = await waitFor(findBlockMenuItem);
      if (!item) { abort(); flash(btn, '自分のポスト or 既にブロック済み'); return; }
      item.click();

      const confirm = await waitFor(() => document.querySelector('[data-testid="confirmationSheetConfirm"]'));
      if (!confirm) { abort(); flash(btn, '確認ダイアログが見つからない'); return; }
      confirm.click();

      // ブロックしたポストはその場で消す
      const cell = article.closest('[data-testid="cellInnerDiv"]') || article;
      cell.style.display = 'none';
    } finally {
      await sleep(150);
      document.body.classList.remove(BUSY_CLASS);
      btn.disabled = false;
    }
  }

  function flash(btn, msg, title = 'ブロック') {
    btn.title = msg;
    btn.dataset.state = 'warn';
    setTimeout(() => { delete btn.dataset.state; btn.title = title; }, 1500);
  }

  // ---- GIF 保存 ----
  // XのGIFは中身がMP4（video.twimg.com/tweet_video/〇〇.mp4）。コマを取り出して.gifに組み直す

  function findGifUrl(article) {
    for (const v of article.querySelectorAll('video')) {
      const src = v.currentSrc || v.src || v.querySelector('source')?.src || '';
      if (/^https:\/\/video\.twimg\.com\/tweet_video\//.test(src)) return src;
      const m = (v.poster || '').match(/\/tweet_video_thumb\/([^./?]+)/);
      if (m) return `https://video.twimg.com/tweet_video/${m[1]}.mp4`;
    }
    // 自動再生が止まっていると <video> は無く、サムネ画像だけが置かれる
    for (const img of article.querySelectorAll('img[src*="/tweet_video_thumb/"]')) {
      const m = img.src.match(/\/tweet_video_thumb\/([^./?]+)/);
      if (m) return `https://video.twimg.com/tweet_video/${m[1]}.mp4`;
    }
    return null;
  }

  function tweetId(article) {
    const a = article.querySelector('a[href*="/status/"] time')?.closest('a');
    return a?.href.match(/\/status\/(\d+)/)?.[1] || String(Date.now());
  }

  function seek(video, t) {
    return new Promise((res) => {
      const timer = setTimeout(res, 3000);
      video.addEventListener('seeked', () => { clearTimeout(timer); res(); }, { once: true });
      video.currentTime = t;
    });
  }

  async function grabFrames(url) {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous'; // video.twimg.com は x.com からの読み出しを許可している
    video.muted = true;
    video.preload = 'auto';
    video.src = url;
    await new Promise((res, rej) => {
      video.addEventListener('loadeddata', res, { once: true });
      video.addEventListener('error', () => rej(new Error('動画を読み込めない')), { once: true });
    });
    const scale = Math.min(1, GIF_MAX_W / video.videoWidth);
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const step = GIF_DELAY_CS / 100;
    const n = Math.min(GIF_MAX_FRAMES, Math.max(1, Math.round(video.duration / step)));
    const frames = [];
    for (let i = 0; i < n; i++) {
      await seek(video, Math.min(i * step + 0.001, Math.max(0, video.duration - 0.001)));
      ctx.drawImage(video, 0, 0, w, h);
      frames.push(ctx.getImageData(0, 0, w, h).data);
    }
    video.removeAttribute('src'); video.load();
    return { frames, w, h };
  }

  // 全コマから色を拾い、メディアンカットで256色にまとめる
  function buildPalette(frames) {
    const total = frames.reduce((s, f) => s + f.length / 4, 0);
    const stride = Math.max(1, Math.floor(total / 60000));
    const s = [];
    let k = 0;
    for (const f of frames) {
      for (let p = 0; p < f.length; p += 4, k++) {
        if (k % stride === 0) s.push(f[p], f[p + 1], f[p + 2]);
      }
    }
    const count = s.length / 3;
    let boxes = [Array.from({ length: count }, (_, i) => i)];
    const range = (box) => {
      const lo = [255, 255, 255], hi = [0, 0, 0];
      for (const i of box) for (let c = 0; c < 3; c++) {
        const v = s[i * 3 + c]; if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v;
      }
      const d = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
      const ch = d[0] >= d[1] && d[0] >= d[2] ? 0 : d[1] >= d[2] ? 1 : 2;
      return { size: d[ch], ch };
    };
    let info = boxes.map(range);
    while (boxes.length < 256) {
      let best = -1;
      for (let b = 0; b < boxes.length; b++) {
        if (boxes[b].length > 1 && (best < 0 || info[b].size > info[best].size)) best = b;
      }
      if (best < 0 || info[best].size === 0) break;
      const ch = info[best].ch;
      const box = boxes[best].sort((a, b) => s[a * 3 + ch] - s[b * 3 + ch]);
      const mid = box.length >> 1;
      const a = box.slice(0, mid), b = box.slice(mid);
      boxes.splice(best, 1, a, b);
      info.splice(best, 1, range(a), range(b));
    }
    const pal = new Uint8Array(256 * 3);
    boxes.forEach((box, j) => {
      let r = 0, g = 0, b = 0;
      for (const i of box) { r += s[i * 3]; g += s[i * 3 + 1]; b += s[i * 3 + 2]; }
      pal[j * 3] = Math.round(r / box.length);
      pal[j * 3 + 1] = Math.round(g / box.length);
      pal[j * 3 + 2] = Math.round(b / box.length);
    });
    return { pal, used: Math.max(1, boxes.length) };
  }

  function makeMapper(pal, used) {
    const cache = new Int16Array(32768).fill(-1);
    return (r, g, b) => {
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let idx = cache[key];
      if (idx >= 0) return idx;
      let bestD = Infinity;
      for (let j = 0; j < used; j++) {
        const dr = r - pal[j * 3], dg = g - pal[j * 3 + 1], db = b - pal[j * 3 + 2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestD) { bestD = d; idx = j; }
      }
      cache[key] = idx;
      return idx;
    };
  }

  class Bytes {
    constructor() { this.buf = new Uint8Array(1 << 20); this.len = 0; }
    grow(n) {
      if (this.len + n <= this.buf.length) return;
      let size = this.buf.length * 2;
      while (size < this.len + n) size *= 2;
      const nb = new Uint8Array(size); nb.set(this.buf.subarray(0, this.len)); this.buf = nb;
    }
    byte(b) { this.grow(1); this.buf[this.len++] = b; }
    u16(v) { this.byte(v & 255); this.byte((v >> 8) & 255); }
    str(t) { for (const c of t) this.byte(c.charCodeAt(0)); }
    bytes(arr) { this.grow(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
    result() { return this.buf.subarray(0, this.len); }
  }

  // GIFのLZW圧縮（最小符号長8）
  const dictStamp = new Int32Array(4096 * 256);
  const dictCode = new Int16Array(4096 * 256);
  let dictGen = 0;
  function writeLzw(out, idx) {
    out.byte(8);
    const CLEAR = 256, EOI = 257;
    let size = 9, next = 258, gen = ++dictGen;
    let acc = 0, bits = 0;
    const block = new Uint8Array(255);
    let bl = 0;
    const put = (b) => { block[bl++] = b; if (bl === 255) { out.byte(255); out.bytes(block); bl = 0; } };
    const emit = (code) => {
      acc |= code << bits; bits += size;
      while (bits >= 8) { put(acc & 255); acc >>>= 8; bits -= 8; }
    };
    emit(CLEAR);
    let prefix = idx[0];
    for (let i = 1; i < idx.length; i++) {
      const k = idx[i];
      const key = (prefix << 8) | k;
      if (dictStamp[key] === gen) { prefix = dictCode[key]; continue; }
      emit(prefix);
      if (next === 4096) {
        emit(CLEAR);
        size = 9; next = 258; gen = ++dictGen;
      } else {
        if (next >= (1 << size)) size++;
        dictStamp[key] = gen; dictCode[key] = next++;
      }
      prefix = k;
    }
    emit(prefix);
    emit(EOI);
    if (bits > 0) put(acc & 255);
    if (bl > 0) { out.byte(bl); out.bytes(block.subarray(0, bl)); }
    out.byte(0);
  }

  async function encodeGif(frames, w, h, delayCs) {
    const { pal, used } = buildPalette(frames);
    const map = makeMapper(pal, used);
    const out = new Bytes();
    out.str('GIF89a');
    out.u16(w); out.u16(h);
    out.byte(0xF7); out.byte(0); out.byte(0); // 256色の共通パレットあり
    out.bytes(pal);
    // 無限ループ
    out.byte(0x21); out.byte(0xFF); out.byte(11); out.str('NETSCAPE2.0');
    out.byte(3); out.byte(1); out.u16(0); out.byte(0);
    const idx = new Uint8Array(w * h);
    for (const f of frames) {
      out.byte(0x21); out.byte(0xF9); out.byte(4); out.byte(0x04); out.u16(delayCs); out.byte(0); out.byte(0);
      out.byte(0x2C); out.u16(0); out.u16(0); out.u16(w); out.u16(h); out.byte(0);
      for (let p = 0, q = 0; q < idx.length; p += 4, q++) idx[q] = map(f[p], f[p + 1], f[p + 2]);
      writeLzw(out, idx);
      await sleep(0); // 画面を固めない
    }
    out.byte(0x3B);
    return new Blob([out.result()], { type: 'image/gif' });
  }

  async function saveGif(article, btn) {
    if (btn.dataset.state === 'busy') return;
    const url = findGifUrl(article);
    if (!url) { flash(btn, 'GIFが見つからない', 'GIFを保存'); return; }
    btn.dataset.state = 'busy';
    btn.title = 'GIFに変換中…';
    try {
      const { frames, w, h } = await grabFrames(url);
      const blob = await encodeGif(frames, w, h, GIF_DELAY_CS);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `x-${tweetId(article)}.gif`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      delete btn.dataset.state;
      btn.title = 'GIFを保存';
    } catch (err) {
      console.error('[x-tweaks] GIF保存に失敗', err);
      delete btn.dataset.state;
      flash(btn, 'GIF保存に失敗: ' + err.message, 'GIFを保存');
    }
  }

  function injectGif(article, caret) {
    if (article.querySelector('.' + GIF_CLASS) || !findGifUrl(article)) return;
    const btn = document.createElement('button');
    btn.className = `${BTN_CLASS} ${GIF_CLASS}`;
    btn.type = 'button';
    btn.appendChild(makeGifIcon());
    btn.title = 'GIFを保存';
    btn.setAttribute('aria-label', 'GIFを保存');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      saveGif(article, btn);
    });
    // 🚫 の左隣に置く
    const block = article.querySelector('.' + BTN_CLASS + ':not(.' + GIF_CLASS + ')') || caret;
    block.parentElement.insertBefore(btn, block);
  }

  // ---- 保存する（mev-radar の x-inbox へ） ----
  // ポストの URL と本文を小さな JSON にして「ダウンロード」フォルダに落とす。
  // mev-radar の自動収集（30分ごと）が x-inbox-*.json を拾い、本文を取り直して台帳に入れる。
  function keepPost(article, btn) {
    const link = article.querySelector('a[href*="/status/"] time')?.closest('a');
    const m = link?.href.match(/\/([A-Za-z0-9_]+)\/status\/(\d+)/);
    if (!m) { flash(btn, 'ポストの URL が見つからない', 'ナレッジに保存する'); return; }
    const data = {
      url: `https://x.com/${m[1]}/status/${m[2]}`,
      id: m[2],
      author: m[1],
      text: article.querySelector('[data-testid="tweetText"]')?.innerText ?? '',
      kept_at: new Date().toISOString(),
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = `x-inbox-${m[2]}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    btn.dataset.state = 'done';
    btn.title = '保存した';
  }

  function injectKeep(article, before) {
    if (article.querySelector('.' + KEEP_CLASS)) return;
    const btn = document.createElement('button');
    btn.className = `${BTN_CLASS} ${KEEP_CLASS}`;
    btn.type = 'button';
    btn.appendChild(makeKeepIcon());
    btn.title = 'ナレッジに保存する';
    btn.setAttribute('aria-label', 'ナレッジに保存する');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      keepPost(article, btn);
    });
    before.parentElement.insertBefore(btn, before);
  }

  function inject(article) {
    const caret = article.querySelector('[data-testid="caret"]');
    if (!caret) return;
    if (article.querySelector('.' + BTN_CLASS + ':not(.' + GIF_CLASS + ')')) { injectGif(article, caret); return; }

    const btn = document.createElement('button');
    btn.className = BTN_CLASS;
    btn.type = 'button';
    btn.appendChild(makeIcon());
    btn.title = 'ブロック';
    btn.setAttribute('aria-label', 'ブロック');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation(); // ポスト詳細に遷移しないように
      blockFromTweet(article, btn);
    });

    // 「…」ボタンの左隣（同じ横並びコンテナ内）に置く
    caret.parentElement.insertBefore(btn, caret);
    injectKeep(article, btn);
    injectGif(article, caret);
  }

  const scan = () => document.querySelectorAll('article[data-testid="tweet"]').forEach(inject);

  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
})();
