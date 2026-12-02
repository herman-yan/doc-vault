/* 宁家服务本地模型引擎：浏览器内运行，不上传任何问题数据。 */
(function (global) {
  'use strict';

  const MODEL_DIR = './model/';
  const PROMPT_HEAD = '<|im_start|>system\n你是宁家服务业务助手。请依据宁家服务资料，用一句话简明回答。<|im_end|>\n<|im_start|>user\n';
  const PROMPT_TAIL = '<|im_end|>\n<|im_start|>assistant\n';
  const VOCAB = 6400;

  let session = null;
  let tokenizer = null;
  let ort = null;
  let loading = null;

  async function fetchPart(url, onProgress) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('下载失败: ' + url + ' (' + resp.status + ')');
    const total = Number(resp.headers.get('Content-Length') || 0);
    if (!resp.body) return new Uint8Array(await resp.arrayBuffer());
    const reader = resp.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (onProgress) onProgress(received, Math.max(total || 0, received));
    }
    const out = new Uint8Array(received);
    let off = 0;
    for (const chunk of chunks) { out.set(chunk, off); off += chunk.length; }
    return out;
  }

  async function load(onProgress) {
    if (session && tokenizer) return true;
    if (loading) return loading;
    loading = (async () => {
      if (onProgress) onProgress('正在加载推理引擎…');
      ort = await import('./ort.min.mjs');
      ort.env.wasm.wasmPaths = './lib/';
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.simd = true;

      if (onProgress) onProgress('正在加载分词器…');
      tokenizer = await global.NingjiaTokenizer.Tokenizer.load(MODEL_DIR + 'tokenizer.json');

      if (onProgress) onProgress('正在下载模型（约 132MB，仅首次，约需 1-3 分钟，请保持页面打开）…');
      const parts = [];
      for (let i = 1; i <= 5; i++) {
        const part = await fetchPart(MODEL_DIR + 'onnx/model.part' + i, (done, total) => {
          if (onProgress) onProgress('正在下载模型 ' + i + '/5：' + Math.round(done / total * 100) + '%');
        });
        parts.push(part);
      }
      const totalLen = parts.reduce((s, p) => s + p.length, 0);
      const buf = new Uint8Array(totalLen);
      let off = 0;
      for (const p of parts) { buf.set(p, off); off += p.length; }

      if (onProgress) onProgress('正在装配模型…');
      session = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'] });
      buf.fill(0);
      return true;
    })();
    try {
      return await loading;
    } catch (e) {
      loading = null;
      throw e;
    }
  }

  function isReady() { return !!(session && tokenizer); }

  // 浏览器里的推理组件一次只允许一个回答在运行。若同一页面同时发起两次提问
  // （例如用户连点两次按钮、或按回车后又点按钮），两个回答会互相冲突并报
  // 「Session mismatch」。这里用一个队列把所有回答严格排成串行的。
  let queue = Promise.resolve();

  async function doAsk(question, options) {
    options = options || {};
    if (!isReady()) await load(options.onProgress);
    const maxNew = options.maxNew || 80;
    const prompt = PROMPT_HEAD + String(question || '').replace(/[\r\n]+/g, ' ') + PROMPT_TAIL;
    let ids = tokenizer.encode(prompt);
    const out = [];
    for (let i = 0; i < maxNew; i++) {
      const input = new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]);
      const res = await session.run({ input_ids: input });
      const data = res.logits.data;
      const off = (ids.length - 1) * VOCAB;
      let best = 0;
      for (let j = 1; j < VOCAB; j++) if (data[off + j] > data[off + best]) best = j;
      out.push(best);
      if (best === 2) break;
      ids.push(best);
      if (options.onToken && i % 4 === 0) options.onToken(tokenizer.decode(out, true));
    }
    return tokenizer.decode(out, true).trim();
  }

  async function ask(question, options) {
    const job = queue.then(async () => {
      try {
        return await doAsk(question, options);
      } catch (e) {
        // 兜底：若组件仍偶发内部状态冲突，稍等后自动重试一次，用户无感
        if (/Session (mismatch|already started)/i.test(String((e && e.message) || e))) {
          await new Promise(r => setTimeout(r, 200));
          return await doAsk(question, options);
        }
        throw e;
      }
    });
    queue = job.catch(() => {});   // 单次失败不阻塞后续提问
    return job;
  }

  global.NingjiaEngine = { load, ask, isReady };
})(window);
