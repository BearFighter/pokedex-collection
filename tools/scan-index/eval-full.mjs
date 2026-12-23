// Evaluates the shipped art index at full catalog scale:
// embeds degraded captures of real cards and ranks them against all 22k entries.
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import * as ort from 'onnxruntime-node';

const TOOLS = import.meta.dirname;
// Defaults assume this folder sits at <repo>/tools/scan-index.
const INDEX = path.join(TOOLS, '..', '..', 'scan-index');
const CACHE = path.join(TOOLS, 'cache', 'low');
const MODEL = path.join(TOOLS, 'cache', 'dinov2-small-q8.onnx');
const CANON_W = 210, CANON_H = 294;
const ART = { x0: 0.08, x1: 0.92, y0: 0.10, y1: 0.52 };
const SIZE = 224, MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
const N_TRIALS = Number(process.argv[2] || 200);

let seed = Number(process.argv[3] || 777);
function rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function randRange(a, b) { return a + rand() * (b - a); }

// ---- index ----
const meta = JSON.parse(await fs.readFile(path.join(INDEX, 'meta.json'), 'utf8'));
const table = JSON.parse(await fs.readFile(path.join(INDEX, 'cards.json'), 'utf8'));
const bin = await fs.readFile(path.join(INDEX, 'embeddings.bin'));
const emb = new Int8Array(bin.buffer, bin.byteOffset, bin.length);
const dim = meta.dim, count = meta.count;
const cards = table.cards.map(([id, name]) => ({ id, name }));
const norms = new Float32Array(count);
for (let r = 0; r < count; r++) {
  let s = 0;
  for (let i = 0; i < dim; i++) { const v = emb[r * dim + i]; s += v * v; }
  norms[r] = Math.sqrt(s) || 1;
}
console.log(`index: ${count} cards, dim ${dim}`);

// ---- model ----
const session = await ort.InferenceSession.create(MODEL);
async function embedFile(file, dy = 0) {
  const { data, info } = await sharp(file).resize(CANON_W, CANON_H, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const y0 = Math.min(0.4, Math.max(0, ART.y0 + dy)), y1 = Math.min(0.7, Math.max(0.2, ART.y1 + dy));
  const ax = Math.round(ART.x0 * info.width), ay = Math.round(y0 * info.height);
  const aw = Math.round((ART.x1 - ART.x0) * info.width), ah = Math.round((y1 - y0) * info.height);
  const art = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
    .extract({ left: ax, top: ay, width: aw, height: ah }).resize(SIZE, SIZE, { fit: 'fill' }).raw().toBuffer();
  const px = new Float32Array(3 * SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) for (let c = 0; c < 3; c++) px[c * SIZE * SIZE + i] = (art[i * 3 + c] / 255 - MEAN[c]) / STD[c];
  const out = await session.run({ pixel_values: new ort.Tensor('float32', px, [1, 3, SIZE, SIZE]) });
  const hidden = out.last_hidden_state;
  const v = new Float32Array(dim);
  let norm = 0;
  for (let i = 0; i < dim; i++) { v[i] = hidden.data[i]; norm += v[i] * v[i]; }
  norm = Math.sqrt(norm) || 1;
  let maxAbs = 0;
  for (let i = 0; i < dim; i++) { v[i] /= norm; maxAbs = Math.max(maxAbs, Math.abs(v[i])); }
  const scale = maxAbs > 0 ? 127 / maxAbs : 0;
  const q = new Int8Array(dim);
  for (let i = 0; i < dim; i++) q[i] = Math.max(-127, Math.min(127, Math.round(v[i] * scale)));
  return q;
}

async function degrade(buf) {
  const meta = await sharp(buf).metadata();
  const w = meta.width, h = meta.height;
  const scale = randRange(0.84, 0.97);
  const cw = Math.round(w * scale), ch = Math.round(h * scale);
  const left = Math.round(randRange(0, w - cw));
  const top = Math.round(randRange(0, h - ch));
  const angle = randRange(-6, 6);
  return sharp(buf)
    .extract({ left, top, width: cw, height: ch })
    .resize(CANON_W, CANON_H, { fit: 'fill' })
    .rotate(angle, { background: '#222' })
    .resize(CANON_W, CANON_H, { fit: 'cover' })
    .blur(randRange(0.4, 1.6))
    .modulate({ brightness: randRange(0.7, 1.3), saturation: randRange(0.75, 1.25) })
    .jpeg({ quality: Math.round(randRange(40, 80)) })
    .toBuffer();
}

// ---- evaluate ----
const files = (await fs.readdir(CACHE)).filter(f => f.endsWith('.webp'));
const picked = [];
for (let t = 0; t < N_TRIALS && files.length; t++) picked.push(files[Math.floor(rand() * files.length)]);
const byCardId = new Map(table.cards.map(([id, name], i) => [id, i]));
const idToName = new Map(cards.map(c => [c.id, c.name]));

let top1 = 0, top5 = 0, top10 = 0, sameNameTop1 = 0, sameNameTop5 = 0, n = 0;
const correctScores = [], wrongScores = [], misses = [];
for (const f of picked) {
  const id = f.replace(/\.webp$/, '').replace(/_/g, '-');
  const row = byCardId.get(id);
  if (row === undefined) continue;
  const buf = await fs.readFile(path.join(CACHE, f));
  const deg = await degrade(buf);
  const tmp = path.join(TOOLS, 'out', 'deg-eval.jpg');
  await fs.writeFile(tmp, deg);
  const WINDOWS = Number(process.env.WINDOWS || 1);
  const dys = WINDOWS >= 3 ? [-0.04, 0, 0.04] : [0];
  const queries = [];
  for (const dy of dys) queries.push(await embedFile(tmp, dy));
  const qn = queries.map(q => {
    let s = 0;
    for (let i = 0; i < dim; i++) s += q[i] * q[i];
    return Math.sqrt(s) || 1;
  });
  const scores = new Float32Array(count);
  for (let r = 0; r < count; r++) {
    const off = r * dim;
    let best = -Infinity;
    for (let qi = 0; qi < queries.length; qi++) {
      const q = queries[qi];
      let dot = 0;
      for (let i = 0; i < dim; i++) dot += q[i] * emb[off + i];
      const s = dot / (qn[qi] * norms[r]);
      if (s > best) best = s;
    }
    scores[r] = best;
  }
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => scores[b] - scores[a]);
  const rank = order.indexOf(row) + 1;
  const trueName = idToName.get(id);
  const sameNameRank = order.findIndex(r => idToName.get(cards[r].id) === trueName) + 1;
  n++;
  correctScores.push(scores[row]);
  for (let k = 1; k <= 5; k++) wrongScores.push(scores[order[k]]);
  if (rank === 1) top1++;
  if (rank <= 5) top5++;
  if (rank <= 10) top10++;
  if (sameNameRank === 1) sameNameTop1++;
  if (sameNameRank <= 5) sameNameTop5++;
  if (rank > 10) misses.push({ id, name: trueName, rank, best: cards[order[0]].id, bestScore: +scores[order[0]].toFixed(3), own: +scores[row].toFixed(3) });
}
const pct = (a, b) => (100 * a / Math.max(1, b)).toFixed(1) + '%';
const mean = a => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
correctScores.sort((a, b) => a - b);
wrongScores.sort((a, b) => a - b);
const p = (arr, q) => arr[Math.floor(q * (arr.length - 1))] || 0;
console.log(`n=${n}`);
console.log(`exact id: top1=${pct(top1, n)} top5=${pct(top5, n)} top10=${pct(top10, n)}`);
console.log(`same name: top1=${pct(sameNameTop1, n)} top5=${pct(sameNameTop5, n)}`);
console.log(`correct cosine  mean=${mean(correctScores).toFixed(3)} p10=${p(correctScores, 0.1).toFixed(3)} p50=${p(correctScores, 0.5).toFixed(3)}`);
console.log(`wrong   cosine  mean=${mean(wrongScores).toFixed(3)} p50=${p(wrongScores, 0.5).toFixed(3)} p95=${p(wrongScores, 0.95).toFixed(3)} p99=${p(wrongScores, 0.99).toFixed(3)}`);
console.log('misses:', misses.slice(0, 12).map(m => `${m.id}(${m.name}) rank ${m.rank} -> ${m.best} ${m.bestScore} vs own ${m.own}`).join(' | ') || 'none');
