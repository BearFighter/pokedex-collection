# Handoff — Pokédex Collection Tracker

## Where this lives
- **Local repo:** `F:\Pokemon TCG exploration game\pokedex-collection`
- **GitHub repo:** https://github.com/BearFighter/pokedex-collection
- **GitHub Pages:** https://bearfighter.github.io/pokedex-collection/ (deploys from `master` / root)
- **Branch:** `master` (pushed, clean at time of handoff)

This was split out from the larger `F:\Pokemon TCG exploration game` workspace (`playtest-app` collection feature) into its own standalone static GitHub Pages app.

## What the app is
A static Pokémon TCG collection tracker styled like a classic Pokédex (red clamshell). No backend; data is stored in browser `localStorage`.

### Login (client-side gate, as requested)
- Username: `damon`
- Password: `warmachinerox`
- Stored session key: `pokedexSessionV1`
- Note: this is client-side only (static GitHub Pages constraint), not real security.

### Main UX / features implemented
- **Closed Pokédex login screen** that animates open on successful login.
- **Top-left Pokédex lens is the camera/scanner button** (opens/closes scanner drawer). Also present on closed login shell.
- Tabs: **Overview**, **Collection**, **Library**, **Goals**.
- **Overview:** totals (Pokémon owned, total cards, playable, near-playable, unique prints, sets touched), generation breakdown, top sets, priority/near-playable list.
- **Collection:** owned Pokémon list with filters (all/near/playable/missing) and sorting:
  - `Evolution chain (A-Z)` (default)
  - `Pokédex # (no chains)`
  - `Alphabetical (A-Z)`
  - Divergent evolution families (e.g. Eevee) are split into separate branch chains (Eevee→Vaporeon separate from Eevee→Umbreon). Root/basic shown as governing category in chain grouping.
- **Detail panel:** sprite/art, dex/gen/meta, types, playable progress (target 4 cards), evolution chain, mechanical variants, owned printings (+1/-1/remove/add).
- **Library:** search by Pokémon name (TCGdex, language-selectable), manual add by set+number, browse-by-set with quick add and **ADD ALL UNOWNED**.
- **Goals:** generation goals (Gen 1–9), set/master-set goals, custom goals with progress; near-playable + set completion panels.
- **Export/Import JSON** (merge import).
- **Scanner drawer:** camera start/stop, card-shaped viewport, capture controls docked **below** the viewport.

## Data sources / important domain notes
- **Card data:** TCGdex v2 API `https://api.tcgdex.net/v2/{lang}/...` (languages used: en, ko, ja, zh-tw).
- **Evolution chains / sprites:** PokeAPI (`https://pokeapi.co/api/v2`) + GitHub sprite URLs. Cached in localStorage (`pokedexEvoCacheV1`).
- **Collection store:** localStorage key `pokedexCollectionV1`.
- **Scan log:** localStorage key `pokedexScanLogV1`.

### Korean/Japanese/English gap-filling (user-confirmed)
- User confirmed: **Korean releases do NOT match English releases; they DO match Japanese releases.**
- TCGdex KO endpoint exists (~95 sets) but is **incomplete/missing card data for some sets** (example observed: `sv2a` in KO returns 0 cards).
- Current fallback order in code (`langFallbackOrder`): 
  - KO preferred: `ko → ja → en → zh-tw`
  - JA preferred: `ja → ko → en → zh-tw`
  - EN preferred: `en → ja → ko → zh-tw`
- Set browse and set+number resolution use these fallbacks to fill KO gaps (so the same physical card can still be identified/added via JA/EN record when KO is missing).

## Scanner implementation (current)
Files: `index.html`, `styles.css`, `app.js`.

### Two identification paths
1. **Visual match (no OCR) — “CAPTURE & MATCH”** (primary)
   - Requires **Set context** (set ID).
   - Loads set card list from TCGdex (with language fallback) and computes perceptual hashes (dHash, horizontal+vertical bits, 9x9 canvas) for card images.
   - Captures camera frame (cropped to card frame by default), hashes it, ranks set cards by Hamming distance, shows top matches with ADD buttons.
   - Hash/index cached in-memory (`matchCache`) per `lang|setId`.
   - Uses TCGdex card images (`.../low.webp`), loaded with `crossOrigin="anonymous"`.

2. **OCR fallback — “OCR ONLY”**
   - Uses Tesseract.js CDN (`https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js`).
   - Crop modes: card frame (default) / full frame; auto-retries full frame if cropped pass finds nothing useful.
   - If OCR lang is non-English, does an extra English OCR pass for set/number.
   - Extracts set+number hints (regex) and can resolve across language fallbacks; if number-only found and Set context is set, resolves within that set.
   - Shows “Show last OCR text” panel.

### Fast workflow for whole sets
- Set browse loads a set (with fallback) and supports **ADD ALL UNOWNED**.
- Scanner has **Set context** input; number-only scans/manual entries can resolve in that set.

## Known issues / bugs (reported)
1. **Misidentification on scan (user-reported, unresolved):**
   - User scanned a **Pikachu** card and the app reported **`AL-48`** (user says this is not on the card anywhere) and failed to recognize it.
   - Root cause not diagnosed yet. Needs reproduction with:
     - the actual card/set/number
     - whether they used CAPTURE & MATCH or OCR ONLY
     - the Set context value
     - the “Show last OCR text” output
     - the top visual matches shown (and distances)
   - Possible causes to investigate:
     - Visual match false positive (dHash is simple; can mis-rank similar/full-art/basic cards; no crop/alignment normalization beyond frame crop).
     - Wrong/empty set context causing match against unintended set.
     - OCR garbage parsed into a bad ID-like token (`AL-48` format is suspicious / not a normal TCGdex ID like `base1-58` or `sv2a-002`; confirm where `AL-48` came from in logs/UI).
     - Set/image CORS or missing images causing partial index.
     - Capture cropping excluding the real card / including background.

2. **OCR is unreliable** (user feedback). Visual matching was added to reduce reliance on OCR, but visual matching currently depends on a correct set context and is a simple dHash (not robust to glare/angle/crop).

3. **TCGdex KO data gaps** for some sets (e.g. sv2a KO has no cards). Mitigated by JA/EN fallback, but this means the stored printing may be the JA/EN record, not a KO-specific record.

4. **No backend / no real auth** (by design for static GitHub Pages). Credentials are in client code.

5. **Visual match CORS risk:** card images loaded from `assets.tcgdex.net` with `crossOrigin="anonymous"`. If CORS fails, hashing fails for those images (errors are caught per-image). Needs verification.

## Files
- `F:\Pokemon TCG exploration game\pokedex-collection\index.html` — UI structure (login, pokedex shell, tabs, scanner drawer)
- `F:\Pokemon TCG exploration game\pokedex-collection\styles.css` — Pokédex styling / responsive layout
- `F:\Pokemon TCG exploration game\pokedex-collection\app.js` — all logic (auth gate, storage, TCGdex/PokeAPI, grouping/sorting, goals, scanner OCR + visual match)
- `F:\Pokemon TCG exploration game\pokedex-collection\README.md`
- `F:\Pokemon TCG exploration game\pokedex-collection\.nojekyll`

## Quick code map (`app.js`)
- Config/constants near top (`LOGIN_USER/PASS`, store keys, API bases, gen ranges).
- Store: `loadStore/saveStore`, `ensurePrintingFromDetail`, `addPrintingById`.
- Evo: `fetchEvolutionForDex`, `getEvoDisplay`, `buildEvolutionChainGroups`.
- Grouping/render: `buildPokemonGroups`, `renderCollection`, `renderDetail`.
- Library: `runLibrarySearch`, `runManualAdd`, `runSetBrowse`.
- Goals: `renderGoals/computeGoalProgress`.
- Scanner: visual match (`dhashFromImageData`, `loadSetForMatching`, `computeSetHashes`, `matchCaptureToSetContext`, `runVisualMatchCapture`) then OCR (`captureFrame`, `extractCardHints`, `runScanCapture`, `handleScanResult`).

## Suggested next steps (for fresh session)
1. **Reproduce the Pikachu mis-ID** with the user’s exact card photo + set context + mode; capture the OCR text and match list. Confirm where `AL-48` came from.
2. **Improve identification reliability (non-OCR first):**
   - Consider stronger in-browser image matching (pHash/aHash combo, ORB-like features are heavy) or serverless/API-based card recognition if acceptable.
   - Add “confirm match” UX showing larger preview + confidence; never auto-add wrong match.
   - Allow matching across a small candidate set list (e.g. recent sets / selected language sets) when set context unknown.
3. **Improve scan cropping/alignment:** add adjustable frame / pinch-zoom / rotate / manual crop; current fixed frame may miss set number or include background.
4. **Better Korean workflow:** explicit “Korean card (matches Japanese set)” mode that defaults DB/lang fallback to JA and prompts for matching JA set ID.
5. **Verify CORS on TCGdex images** in browser; if blocked, add fallback (fetch via `https://images.weserv.nl/?url=` or proxy) or use OCR+number-only flow.
6. **QA pass in browser** (mobile camera + desktop) for scanner permissions, layout, and Pages deploy.
