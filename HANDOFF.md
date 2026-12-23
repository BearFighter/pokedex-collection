# Handoff — MasterDex

> **Testing requires a push (Damon).** The game and the collection app are tested from their deployed/PWA builds - uncommitted or local-only work cannot be tested. Always commit **and push** changes (this app deploys GitHub Pages from `master`).

## Where this lives
- **Local repo:** `F:\Pokemon TCG exploration game\pokedex-collection`
- **GitHub repo:** https://github.com/BearFighter/pokedex-collection
- **GitHub Pages:** https://bearfighter.github.io/pokedex-collection/ (deploys from `master` / root)
- **Branch:** `master`

The app is called **MasterDex**. The folder, repo and storage keys keep their original
`pokedex` names on purpose (renaming the localStorage keys would orphan saved collections).

Originally split out of the larger `F:\Pokemon TCG exploration game` workspace (`playtest-app` collection feature) into a standalone static GitHub Pages app.

## What the app is
A static Pokémon TCG collection tracker styled like a classic Pokédex (red clamshell). No backend; everything is stored in browser `localStorage`. It serves two purposes:
1. **Master collecting** — track printings, sets, species, languages, artists, living dex.
2. **A card game** where a Pokémon becomes **PLAYABLE** once you own **4 distinct ability variants** of it (`RULE_TARGETS.playableCards = 4`). A "variant" is one unique attack/ability signature; reprints with identical abilities count as the same variant.

### Login (client-side gate, as requested)
- Username: `damon` / Password: `warmachinerox` (default account)
- Accounts live in plain text in `app.js` (`ACCOUNTS`), session in `pokedexSessionV1`.
- This is a client-side gate only, not real security. The collection store is **not per-user** — all accounts on one browser share `pokedexCollectionV1`.

### Main UX
- **Closed Pokédex login screen** that animates open on success.
- **Top-left Pokédex lens = scanner button** (opens the scanner drawer). On phones there is also a floating scanner button (bottom right) and the scanner opens as a full-screen overlay.
- Tabs: **Overview**, **Collection**, **Library**, **Goals**; footer has **EXPORT / IMPORT**.

#### Overview
- Stat tiles: Pokémon owned, total cards, playable (4+), near playable, unique prints, sets touched.
- **"FOR THIS GAME: 4 VARIANTS = PLAYABLE"** explainer note under the stats.
- Generation bars, top sets, priority catch list (closest to playable).
- `x/4` badges in Collection/priority rows carry tooltips explaining the variant target.

#### Collection
- Owned Pokémon groups with filters (all / near playable / playable / missing variants) and sorts (evolution chain A–Z default, Pokédex #, A–Z).
- Divergent evolution families (e.g. Eevee) split into separate branch chains.
- **Clicking a row opens the Pokédex entry modal:** art, dex/gen/meta, types, playable progress, evolution chain, mechanical variants, owned printings with **-1 / +1 / REMOVE**, language picker and **ALL CARDS FOR THIS POKÉMON (MISSING & OWNED)** browser.

#### Library
- **One shared search bar** with a glowing **POKéMON / SETS** mode toggle; both modes share the same status line and results window.
  - Pokémon mode: name search via TCGdex, language-selectable; results deduplicated to unique ability variants (earliest print shown), with an "Owned?" checkbox and ADD/ADD +1 per row.
  - Sets mode: enter a set ID (e.g. `base1`, `sv2a`, `sv01`) to load every card with per-card ADD and **ADD ALL UNOWNED**; header shows `x/y owned`.
- **MANUAL ADD** button in the card header opens a modal (set ID + number + language) for exact card entry / non-English cards.

#### Goals
Goal types (each has an inline hint in the UI):
- **Generation goal** — unique species owned in one gen.
- **Living Dex** — one card per species, target 1025.
- **Set / master set goal** — owned printings in a set vs its TCGdex total (secrets included).
- **Every card of a Pokémon** — EN printings owned vs the EN checklist count (fetched at creation).
- **Every language of a Pokémon** — ≥1 owned card in each of EN/JA/KO/ZH-TW (target 4).
- **Artist collection** — EN printings by one illustrator vs their EN catalogue count (fetched at creation).
- **Playable team (game)** — counts PLAYABLE Pokémon toward a team size (default 6).
- **Custom goal** — manual counter with +1/-1.
- Goals panel also shows nearly-playable priorities and per-set completion bars.
- Note: species/artist/set target counts are **snapshots at creation time**; new releases don't update them automatically.

## Mobile / PWA pass
Primary use case is an iPhone 16 PWA added to the home screen; Android phones are the secondary case.

- **Installable PWA:** `manifest.webmanifest` (standalone, theme #a80820), `icons/` (192, 512, maskable 512, apple-touch 180), `theme-color`, `apple-mobile-web-app-*` meta. Status bar style is `black` (page starts below it).
- **Safe areas:** `--sat/--sab/--sal/--sar` CSS vars wrap every `env(safe-area-inset-*)` use (header, footer, fixed scanner, modals). `100dvh` is used instead of `100vh` where it matters.
- **Compact header:** on phones the clock and LEDs hide, the lens shrinks, and the title/subtitle stay on one line.
- **Tab bar:** 4 equal columns with tiny labels (no horizontal scrollbar), and it is `position: sticky` on phones. `.dex-shell` uses `overflow: clip` (not `hidden`) so sticky works.
- **Overview game mode:** the "GAME MODE" button in the Trainer Overview head toggles the rule note, the PLAYABLE/NEAR tiles and the Priority Catch List. Default is ON on desktop, OFF on phones; the choice is saved in `pokedexPrefsV1` (not exported).
- **Scanner is a full-screen overlay on phones** (`position: fixed`, sticky dark header, body scroll locked). The viewfinder keeps its intentional card-shaped 5:7 aspect, only height-capped to the screen. START doubles as STOP; the capture button reads START CAMERA until the stream runs. Matches sit directly under the capture bar and scroll horizontally as a carousel.
- **Scanner settings/details are viewport-fixed modals** - on phones they are bottom sheets. (They used to be absolutely positioned inside the very tall drawer body, so they could open off-screen.)
- **Detail modal is a full-screen sheet on phones** with a sticky head and safe-area padding.
- **No nested scroll traps on phones:** the collection list and library results scroll with the page.
- **Library search field is the main element:** full-width input, full-width SEARCH button, language select below, long help text hidden on phones.
- **Touch targets:** buttons/checkboxes/mini-btns are enlarged on phones.
- **Login fits small screens:** below 720px tall the decorative numpad hides.

## Data & storage
- **Collection store:** `pokedexCollectionV1` — `{ v, updatedAt, displayChoices, printings: { [cardId]: {...} }, goals: [] }`.
- **Session:** `pokedexSessionV1`. **Evolution cache:** `pokedexEvoCacheV1`. **Scan log:** `masterdexScanLogV2` (the old `pokedexScanLogV1` is left untouched but no longer shown).
- Printings are keyed by lang-aware TCGdex card IDs (e.g. `base1-58`, `SV2a-025`).
- Export/Import is JSON (import merges, keeping max qty).

## Data sources
- **Card data:** TCGdex v2 `https://api.tcgdex.net/v2/{lang}/...` (en, ko, ja, zh-tw, fr, de supported in search).
- **Evolution chains / sprites:** PokeAPI + GitHub sprite URLs.
- Known TCGdex gaps: KO data is incomplete for some sets (e.g. `sv2a` KO has no cards), so the app falls back KO→JA→EN→ZH-TW (`langFallbackOrder`). Some JP card images 404 (broken thumbnails).

## Scanner
Opened from the lens button. Works from the live camera **or a photo file (USE A PHOTO)**.

### Identification order (Damon's spec)
1. **NAME** - title-band OCR, fuzzy-matched against every real card name.
2. **ART** - DINOv2-small embedding of the artwork window, nearest neighbours in a prebuilt local index of every English TCGdex card.
3. **TEXT** - body OCR, matched against the candidates' attack/ability names.
4. **NUMBER** - collector number / printed total / set abbreviation, validated against TCGdex set data (last resort only).

Name and art normally decide a scan; text and number stages only run when the top candidates are still close. Every stage validates against the catalog and reports what it read and why it was rejected - nothing passes through unchecked.

### Art index (the part that makes it work without set context)
- `scan-index/` holds `embeddings.bin` (int8, 384-dim DINOv2 CLS embeddings of the artwork window for every English TCGdex card), `cards.json` (compact card + set table) and `meta.json`.
- Built by `tools/scan-index/build-index.mjs` (see the `scan-index-tools` folder in the parent workspace): crawls TCGdex, caches every `low.webp`, runs `dinov2-small-q8.onnx` via onnxruntime-node, writes the app files. Re-run to refresh after new sets.
- The app loads `onnxruntime-web` (CDN) + `scan-model/dinov2-small-q8.onnx` (local) and embeds the capture with the exact same preprocessing as the builder: canonical 210x294 card, art window x 8-92% y 10-52%, 224x224 stretch, ImageNet normalization, CLS token, L2 normalize, int8 quantize.
- Cosine similarity over int8 is exact up to rounding, so the shipped index is compact without changing rankings.
- Artwork is language-independent: a Korean/Japanese card matches the English index entry for the same artwork.

### Capture
- The alignment frame is mapped to video pixels through the real DOM rects and the `object-fit: cover` transform.
- Captures are tightened onto the card only when a confident card-shaped rectangle is found (edge map -> connected components -> convex hull -> minimum-area rotated rectangle, cropped upright). In the camera path the box must cover at least half the guide; otherwise the guide crop is used unchanged - a wrong crop is worse than none.
- A capture quality gate rejects dark/blown-out/blurry/empty frames with explicit reasons.

### Strictness
- Name matches below 0.72 are rejected (with the closest name and its score shown).
- OCR set codes must exist in TCGdex abbreviations; printed totals must match a real set's official/total count; card numbers must exist in the set.
- A scan that resolves nothing shows NO CONFIDENT MATCH plus the closest untrusted guesses and the stage-by-stage report.

### Known scanner issues
- The index is English-only in v1 (art is shared across languages, so non-English cards of the same artwork still match; printings that only exist in other languages won't).
- Very old TCGdex images are 245x337 - the tiny collector number is often unreadable there (stage 4 rejects it rather than guessing).
- Stylised card names OCR imperfectly; that is why art is weighted above name and name is never required.
- Same-artwork reprints (e.g. Base Set vs Base Set 2) tie on art; the scanner says "same artwork in N printings" and asks you to pick by set/number.
- The live camera path can only be truly verified on a device; the pipeline is verified with real card photos through USE A PHOTO.

### Verified (2026-12-23)
- Full-catalog art retrieval on 182 degraded captures: exact-id top-1 83.0%, top-5 96.7%, same-name top-1 93.4%.
- End-to-end through the real UI path with synthetic desk photos: Base Set Pikachu / Charizard / Blastoise all resolved #1 from clean, desk, blurry and tilted photos; a non-card photo is rejected with an explicit message.
- 22,120 of 22,131 English cards indexed; 11 have no TCGdex image (HTTP 404).


## Manual add / non-English workflow
- For KO/JA cards enter set ID + card number (language optional); the resolver tries ID padding variants and language fallbacks.
- Reverse: `sv2a` + `001` is documented in the UI as the example.

## Testing notes for a new session
- No test framework. Verification used:
  - `node --check app.js` for syntax.
  - A local static server (`node` one-liner) + the in-app browser.
  - Extracted pure functions run in Node (hint parsing, candidate ranking) and in the page (art descriptor benchmark, band-crop OCR on a real card image).
  - `USE A PHOTO` with a TCGdex card image through a `DataTransfer` file input to exercise the full OCR pipeline.
- Browser console noise: `favicon.ico` 404 is expected; a Tesseract "r.slice(...).join" uncaught error appears if an OCR run is interrupted by reload.

## Suggested next steps
1. Extend the art index beyond English (JA/KO/ZH-only printings) by adding their sets to the builder.
2. Full perspective warp (homography) instead of the rotated-rect crop for very angled photos.
3. Variant-aware printing model (reverse holo, 1st edition, promo stamp, language as part of printing identity) for true master/grandmaster sets.
4. Grandmaster + promo goals, and species goals across languages (needs a reliable per-language species name source, e.g. PokeAPI species names).
5. Graded/slab/sealed goals would need new fields (grade, cert, product) — currently out of scope.
6. Per-user storage or explicitly present the app as single-collection; today accounts are cosmetic.
7. Cache the set list / set metadata in localStorage (the scanner caches set metadata for 14 days; the library does not).
8. Better KO workflow: explicit "Korean card = Japanese set" mode defaulting the fallback to JA.
9. Add a reminder to export (data is local only and lost if browser data is cleared).

## Code map (`app.js`, single IIFE)
- Config: `ACCOUNTS`, store keys, `API_BASE`, `GEN_RANGES`, `RULE_TARGETS`.
- Storage: `loadStore/saveStore`, `ensurePrintingFromDetail`, `addPrintingById`, `setOwned`, `adjustQty`, `removePrinting`.
- API: `getCardDetail`, `searchCardsByName`, `searchCardsByIllustrator`, `getSet`, `getSetIds`, `isKnownSetId`, `resolveSetToken`, `getSetMeta`, `findSetsByCardTotal`, `resolveNumberAcrossSets`.
- Grouping/render: `buildPokemonGroups`, `renderCollection`, `renderDetail`, `renderDetailAllCards`, `renderPokeRow`.
- Library: `runLibrarySearch`, `renderLibraryResults`, `renderLibraryCardRow`, `runSetBrowse`, `renderSetBrowseRow`, `runManualAdd`, `setLibraryMode`, `runLibraryAction`.
- Goals: `bindGoals`, `computeGoalProgress`, `renderGoals`.
- Scanner: index (`scanLoadIndex`, `scanNearestArt`), model (`scanEnsureModel`, `scanEmbedCanvas`), OCR (`scanEnsureOcr`, `scanOcrCanvas`, `preprocessForOcr`, `cropRegion`), capture (`guideRectInVideo`, `captureFromVideo`, `detectCardBox`, `convexHull`, `minAreaRect`, `cardCanvasFrom`, `analyzeCapture`), identification (`scanIdentify`, `scanCleanName`, `scanFuzzyNames`, `parseNumberReadings`, `scanLoadSetMeta`), results (`renderScanReport`, `scanCandidateEntry`, `scanAddMatch`), verify modal (`openScanVerify`, `renderScanVerify`, `scanVerifySearch`), feed (`addScanLog`, `renderScanLog`), autoscan (`scanAutoTick`, `setAutoScan`), wiring (`bindScanner`). Debug handle: open the app with `?scanDebug` to get `window.__scanDebug`.

## Files
- `index.html` — UI structure (login, shell, tabs, modals, scanner drawer)
- `styles.css` — Pokédex styling / responsive layout, including the mobile/PWA section at the end
- `app.js` — all logic
- `manifest.webmanifest` + `icons/` — PWA install metadata and home-screen icons
- `README.md` — public-facing description
- `HANDOFF.md` — this file
