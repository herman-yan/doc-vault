/* 轻量 ByteLevel BPE 分词器，兼容 minimind-3 / Qwen 的 tokenizer.json */
(function (global) {
  'use strict';

  function bytesToUnicode() {
    const bs = [];
    for (let b = 33; b <= 126; b++) bs.push(b);
    for (let b = 161; b <= 172; b++) bs.push(b);
    for (let b = 174; b <= 255; b++) bs.push(b);
    const cs = bs.slice();
    let n = 0;
    for (let b = 0; b < 256; b++) {
      if (!bs.includes(b)) { bs.push(b); cs.push(256 + n); n++; }
    }
    const map = {};
    bs.forEach((b, i) => { map[b] = String.fromCharCode(cs[i]); });
    return map;
  }

  const BYTE_ENC = bytesToUnicode();
  const BYTE_DEC = Object.fromEntries(Object.entries(BYTE_ENC).map(([k, v]) => [v, Number(k)]));

  // GPT-2 风格正则拆分： contractions / letters / numbers / others
  const SPLIT_RE = /'s|'t|'re|'ve|'m|'ll|'d| ?[A-Za-z]+| ?\d+| ?[^\sA-Za-z\d]+|\s+(?!\S)|\s+/g;

  class Tokenizer {
    constructor(json) {
      this.vocab = json.model.vocab;
      this.merges = new Map();
      (json.model.merges || []).forEach((m, i) => {
        const pair = Array.isArray(m) ? m.join(' ') : m;
        this.merges.set(pair, i);
      });
      this.added = new Map();
      (json.added_tokens || []).forEach(t => this.added.set(t.content, t.id));
      this.decoderMap = new Map();
      Object.entries(this.vocab).forEach(([tok, id]) => this.decoderMap.set(id, tok));
    }

    static async load(url) {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('分词器加载失败 ' + resp.status);
      return new Tokenizer(await resp.json());
    }

    encodeByteLevel(text) {
      const bytes = new TextEncoder().encode(text);
      let s = '';
      for (const b of bytes) s += BYTE_ENC[b];
      return s;
    }

    bpe(word) {
      if (this.vocab[word] !== undefined) return [word];
      let parts = Array.from(word);
      while (parts.length > 1) {
        let bestPair = null, bestRank = Infinity;
        for (let i = 0; i < parts.length - 1; i++) {
          const rank = this.merges.get(parts[i] + ' ' + parts[i + 1]);
          if (rank !== undefined && rank < bestRank) { bestRank = rank; bestPair = i; }
        }
        if (bestPair === null) break;
        parts.splice(bestPair, 2, parts[bestPair] + parts[bestPair + 1]);
      }
      return parts;
    }

    encode(text) {
      const out = [];
      // 先按特殊 token 切分
      const specials = [...this.added.keys()].sort((a, b) => b.length - a.length);
      let segments = [{ text, special: false }];
      for (const sp of specials) {
        const next = [];
        for (const seg of segments) {
          if (seg.special) { next.push(seg); continue; }
          let idx = seg.text.indexOf(sp);
          if (idx < 0) { next.push(seg); continue; }
          if (idx > 0) next.push({ text: seg.text.slice(0, idx), special: false });
          next.push({ text: sp, special: true });
          let rest = seg.text.slice(idx + sp.length);
          while ((idx = rest.indexOf(sp)) >= 0) {
            if (idx > 0) next.push({ text: rest.slice(0, idx), special: false });
            next.push({ text: sp, special: true });
            rest = rest.slice(idx + sp.length);
          }
          if (rest) next.push({ text: rest, special: false });
        }
        segments = next;
      }
      for (const seg of segments) {
        if (seg.special) { out.push(this.added.get(seg.text)); continue; }
        const matches = seg.text.match(SPLIT_RE) || [];
        for (const chunk of matches) {
          const enc = this.encodeByteLevel(chunk);
          for (const piece of this.bpe(enc)) {
            const id = this.vocab[piece];
            if (id !== undefined) out.push(id);
          }
        }
      }
      return out;
    }

    decode(ids, skipSpecial) {
      let s = '';
      for (const id of ids) {
        if (skipSpecial && [...this.added.values()].includes(id)) continue;
        const tok = this.decoderMap.get(Number(id));
        if (tok === undefined) continue;
        s += tok;
      }
      const bytes = [];
      for (const ch of s) {
        const b = BYTE_DEC[ch];
        if (b !== undefined) bytes.push(b);
      }
      return new TextDecoder().decode(new Uint8Array(bytes));
    }
  }

  global.NingjiaTokenizer = { Tokenizer, bytesToUnicode };
})(window);
