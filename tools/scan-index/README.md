# Scan index builder

Build-time tooling for MasterDex's artwork-first card scanner. Not used by the
app at runtime.

## What it does

`build-index.mjs`:

1. Crawls every English set from TCGdex (`api.tcgdex.net/v2/en`).
2. Downloads each card's `low.webp` once into `cache/low/` (incremental).
3. Embeds the artwork window with **DINOv2-small** (open-source ONNX, q8,
   384-dim CLS token) via `onnxruntime-node`.
4. L2-normalizes, quantizes to int8 and writes the app files:
   - `../../scan-index/embeddings.bin`
   - `../../scan-index/cards.json`
   - `../../scan-index/meta.json`

The app performs the exact same preprocessing at scan time (canonical
210x294 card, artwork window x 8-92% / y 10-52%, 224x224 stretch, ImageNet
normalization), so query and reference embeddings live in the same space.

## Setup

```sh
npm install
# one-time model download (23 MB)
curl -L https://huggingface.co/Xenova/dinov2-small/resolve/main/onnx/model_quantized.onnx -o cache/dinov2-small-q8.onnx
```

## Run

```sh
node build-index.mjs                 # full build (resumes from the image cache)
node build-index.mjs --limit=300     # quick smoke test
node eval-full.mjs 200              # retrieval accuracy on 200 degraded captures
```

Options: `--out=`, `--cache=`, `--model=`, `--concurrency=`.

## Measured

Full catalog (22,120 indexed cards), 182 degraded captures (crop jitter,
rotation ±6°, blur, brightness, JPEG): exact-id top-1 83.0%, top-5 96.7%,
same-name top-1 93.4% (3 shifted query windows). Correct matches score
0.807 mean cosine; the wrong-match 99th percentile is 0.872 - scores overlap,
which is why the app fuses name/text/number stages instead of trusting art alone.

11 cards have no TCGdex image (HTTP 404) and cannot be art-matched; they still
resolve by name/number.
