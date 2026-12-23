// Builds the artwork-first scan index for MasterDex.
// 1. Crawl every English TCGdex set and card.
// 2. Download each card's low.webp once (disk cache).
// 3. Embed the artwork region with DINOv2-small (open-source ONNX).
// 4. Emit scan-index/{embeddings.bin,cards.json,meta.json} into the app.
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import * as ort from 'onnxruntime-node';

const API = 'https://api.tcgdex.net/v2/en';
const TOOLS = import.meta.dirname;
const arg = (name, def) => {
  const hit = process.argv.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
// Defaults assume this folder sits at <repo>/tools/scan-index.
const CACHE = arg('cache', path.join(TOOLS, 'cache', 'low'));
const MODEL = arg('model', path.join(TOOLS, 'cache', 'dinov2-small-q8.onnx'));
const OUT_DIR = arg('out', path.join(TOOLS, '..', '..', 'scan-index'));
await fs.mkdir(CACHE, { recursive: true });
await fs.mkdir(OUT_DIR, { recursive: true });
try { await fs.access(MODEL); } catch {
  console.error(`Missing model: ${MODEL}\nDownload it once:\n  https://huggingface.co/Xenova/dinov2-small/resolve/main/onnx/model_quantized.onnx\n  -> save as cache/dinov2-small-q8.onnx (or pass --model=...)`);
  process.exit(1);
}

const LIMIT = Number(arg('limit', 0));
const CONCURRENCY = Number(arg('concurrency', 10));

const CANON_W = 210, CANON_H = 294;
const ART = { x0: 0.08, x1: 0.92, y0: 0.10, y1: 0.52 };
const SIZE = 224;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

async function fetchJson(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      if (attempt === 4) throw e;
      await new Promise(r => setTimeout(r, 700 * (attempt + 1)));
    }
  }
}
function safeName(id) { return id.replace(/[^a-zA-Z0-9_-]+/g, '_'); }
async function download(url, file) {
  try { return await fs.readFile(file); } catch { /* not cached */ }
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      await fs.writeFile(file, buf);
      return buf;
    } catch (e) {
      if (attempt === 4) throw e;
      await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
    }
  }
}

// ---- model ----------------------------------------------------------------
const session = await ort.InferenceSession.create(MODEL);

async function embed(buf) {
  const { data, info } = await sharp(buf)
    .resize(CANON_W, CANON_H, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const x0 = Math.round(ART.x0 * info.width), x1 = Math.round(ART.x1 * info.width);
  const y0 = Math.round(ART.y0 * info.height), y1 = Math.round(ART.y1 * info.height);
  const art = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
    .extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
    .resize(SIZE, SIZE, { fit: 'fill' })
    .raw()
    .toBuffer();
  const px = new Float32Array(3 * SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) {
    for (let c = 0; c < 3; c++) px[c * SIZE * SIZE + i] = (art[i * 3 + c] / 255 - MEAN[c]) / STD[c];
  }
  const out = await session.run({ pixel_values: new ort.Tensor('float32', px, [1, 3, SIZE, SIZE]) });
  const hidden = out.last_hidden_state;
  const dim = hidden.dims[hidden.dims.length - 1];
  const v = new Float32Array(dim);
  for (let i = 0; i < dim; i++) v[i] = hidden.data[i]; // CLS token
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  let maxAbs = 0;
  for (let i = 0; i < dim; i++) { v[i] /= norm; maxAbs = Math.max(maxAbs, Math.abs(v[i])); }
  const scale = maxAbs > 0 ? 127 / maxAbs : 0;
  const q = new Int8Array(dim);
  for (let i = 0; i < dim; i++) q[i] = Math.max(-127, Math.min(127, Math.round(v[i] * scale)));
  return q;
}

// ---- crawl ----------------------------------------------------------------
console.log('fetching set list...');
const sets = await fetchJson(`${API}/sets`);
const allCards = [];
const setPrefix = new Map(); // setId -> image prefix
for (const set of sets) {
  try {
    const detail = await fetchJson(`${API}/sets/${set.id}`);
    for (const c of detail.cards || []) {
      if (!c.image) continue;
      allCards.push({ id: c.id, name: c.name || '', localId: String(c.localId || ''), setId: set.id, setName: set.name || '', image: c.image });
      const cut = c.image.lastIndexOf('/');
      if (cut > 0) setPrefix.set(set.id, c.image.slice(0, cut + 1));
    }
  } catch (e) {
    console.warn('set failed', set.id, e.message);
  }
}
console.log(`catalog cards: ${allCards.length}`);
const cards = LIMIT ? allCards.slice(0, LIMIT) : allCards;

// ---- download + embed ------------------------------------------------------
const rows = [];
const failed = [];
let done = 0;
const started = Date.now();
async function worker(queue) {
  while (queue.length) {
    const card = queue.shift();
    try {
      const buf = await download(card.image + '/low.webp', path.join(CACHE, safeName(card.id) + '.webp'));
      const q = await embed(buf);
      rows.push({ card, q });
    } catch (e) {
      failed.push({ id: card.id, error: e.message });
    }
    done++;
    if (done % 100 === 0) {
      const rate = done / ((Date.now() - started) / 1000);
      const eta = Math.round((cards.length - done) / Math.max(0.01, rate));
      console.log(`${done}/${cards.length} (${rate.toFixed(1)}/s, eta ${eta}s) failed=${failed.length}`);
    }
  }
}
const queue = cards.slice();
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(queue)));

// ---- write index -----------------------------------------------------------
rows.sort((a, b) => a.card.id.localeCompare(b.card.id));
const dim = rows[0].q.length;
const bin = Buffer.alloc(rows.length * dim);
rows.forEach((r, i) => { for (let k = 0; k < dim; k++) bin.writeInt8(r.q[k], i * dim + k); });
await fs.writeFile(path.join(OUT_DIR, 'embeddings.bin'), bin);
// Compact card table: [id, name, setIndex, localId]; sets table holds name + image prefix.
const setIds = [...new Set(rows.map(r => r.card.setId))];
const setIdx = new Map(setIds.map((id, i) => [id, i]));
const setName = new Map(rows.map(r => [r.card.setId, r.card.setName]));
const setTable = setIds.map(id => [id, setName.get(id) || '', setPrefix.get(id) || '']);
const cardTable = rows.map(r => [r.card.id, r.card.name, setIdx.get(r.card.setId), r.card.localId]);
await fs.writeFile(path.join(OUT_DIR, 'cards.json'), JSON.stringify({ sets: setTable, cards: cardTable }));
await fs.writeFile(path.join(OUT_DIR, 'meta.json'), JSON.stringify({
  version: 1,
  builtAt: new Date().toISOString(),
  count: rows.length,
  dim,
  model: 'dinov2-small-q8',
  canon: [CANON_W, CANON_H],
  art: ART,
  input: { size: SIZE, mean: MEAN, std: STD },
  failed: failed.length,
}, null, 2));
await fs.mkdir(path.join(TOOLS, 'out'), { recursive: true });
await fs.writeFile(path.join(TOOLS, 'out', 'build-failures.json'), JSON.stringify(failed, null, 2));
console.log(`wrote ${rows.length} embeddings (dim ${dim}, ${(bin.length / 1024 / 1024).toFixed(2)} MB) to ${OUT_DIR}`);
console.log(`failed: ${failed.length}`);
