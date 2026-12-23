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
- **Session:** `pokedexSessionV1`. **Evolution cache:** `pokedexEvoCacheV1`. **Scan log:** `pokedexScanLogV1`.
- Printings are keyed by lang-aware TCGdex card IDs (e.g. `base1-58`, `SV2a-025`).
- Export/Import is JSON (import merges, keeping max qty).

## Data sources
- **Card data:** TCGdex v2 `https://api.tcgdex.net/v2/{lang}/...` (en, ko, ja, zh-tw, fr, de supported in search).
- **Evolution chains / sprites:** PokeAPI + GitHub sprite URLs.
- Known TCGdex gaps: KO data is incomplete for some sets (e.g. `sv2a` KO has no cards), so the app falls back KO→JA→EN→ZH-TW (`langFallbackOrder`). Some JP card images 404 (broken thumbnails).

## Scanner
Opened from the lens button. Works from the live camera **or a photo file (USE A PHOTO)**, which runs the same pipeline on a full-resolution image.

### Capture
- Overlay rectangle is mapped to video pixels through the `object-fit: cover` transform (`mapOverlayToVideo`) — the on-screen preview and the captured crop now match. (Previously fixed fractions of the raw frame were used, which on a phone captured a completely different, landscape area.)
- Capture is upscaled to ~2200px long side, contrast-boosted (×1.18), JPEG 0.96.
- Camera is asked for its maximum resolution; a **LOW RESOLUTION** warning appears under 1000px wide.
- **Visual match** (CAPTURE with Set Context): 6×6 RGB art descriptor per set card, ranked against the capture. **OCR** (OCR button / CAPTURE without context): text pipeline below.
- **Set Context** accepts a TCGdex set ID (`sv2a`) or a set name (`151`, `Paldea Evolved`, unique prefix like `paldea`). `resolveSetToken` maps names via the TCGdex `/sets` list; a datalist of set names is populated when the scanner opens.

### OCR pipeline
- Tesseract.js v5 (CDN). **One worker per language, reused** across passes/scans (`getOcrWorker`).
- Pass 1: full card, PSM 3. Pass 2 (if no plausible set+number): **number band** (bottom 12%), PSM 6 (block - the band is several stacked lines). Pass 3: **title band** (top 14%), PSM 7; its name only replaces the full-pass name when the latter is unusable.
- OCR language selectable (default **English**); OCR lines below confidence 55 are dropped.

### Parsing & routing (`extractCardHints` → `handleScanResult`)
- Collects all set+number candidates in reliability order; validates them against the real TCGdex set list (`isKnownSetId`, per language) before lookup. Bogus OCR set codes (`ba`, `hp`, `stage`, …) are ignored and the printed number is used.
- Printed set size (`58/102`) identifies candidate sets by card count (`findSetsByCardTotal`, matching the printed **official** count or the total-with-secrets); the number is resolved in each (`resolveNumberAcrossSets`) and the OCR name picks between them.
- Valid set+number: cross-language lookup → confirm card (never auto-added).
- Otherwise name search: candidates ranked by mechanic hits (attack/ability names found in the OCR text) then art distance (`rankScanCandidates`), rendered with confirm buttons (`renderCandidateList`).
- Next band/context/fallbacks keep the scan moving instead of dead-ending.

### Art descriptor
- `artDescriptorFromImageData`: 6×6 RGB block averages, per-channel mean removed, contrast normalised, int8 (108 values); distance = mean absolute difference over 5 jittered windows.
- Measured on 200 synthetic degraded captures (blur, brightness, rotation, offset, noise): **100% top-1 vs 72% for the old dHash**, margin 2.64× vs 1.10×. (Matches the methodology/results published by pk-scan, an open-source Expo card scanner.)
- Visual-match confidence uses the margin over the runner-up, not an absolute distance.

### Known scanner issues
- Live camera path is **untested in the dev environment** (no camera); it was verified numerically (overlay mapping) and end-to-end with a real card image via USE A PHOTO (Base Set Pikachu resolves to `base1-58` with a single confirm card).
- Stylised card names still OCR poorly sometimes; the title band can read garbage on some cards.
- English printed set codes (`SVI`, `PAL`, `OBF`, …) are not TCGdex set IDs, so they fall back to the printed number + Set Context.
- Name-only scans rank at most the first 8 detail-fetched candidates; the correct printing may be outside that slice if no number was read.
- Korean cards need the Korean OCR language selected (default is English).
- No card-rectangle auto-detection yet; the user must align the card in the overlay.
- Previously reported Pikachu mis-ID (`AL-48`) is addressed by the set validation + band passes, but should be re-tested on a real card.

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
1. **Species-scoped art index** for name-only scans: art-rank all name results (cap ~60 images) before fetching details, instead of only the first 8.
2. **Card rectangle detection** (simple quad/edge detection in canvas) to auto-align the card, removing the overlay dependency.
3. **Variant-aware printing model** (reverse holo, 1st edition, promo stamp, language as part of printing identity) for true master/grandmaster sets.
4. **Grandmaster + promo goals**, and species goals across languages (needs a reliable per-language species name source, e.g. PokeAPI species names).
5. **Graded/slab/sealed goals** would need new fields (grade, cert, product) — currently out of scope.
6. **Per-user storage** or explicitly present the app as single-collection; today accounts are cosmetic.
7. Cache the set list / set metadata in localStorage (currently in-memory per session).
8. Better KO workflow: explicit "Korean card = Japanese set" mode defaulting the fallback to JA.
9. OCR: dedicated number-band pass with a digit/letter whitelist.
10. Add a reminder to export (data is local only and lost if browser data is cleared).

## Code map (`app.js`, single IIFE)
- Config: `ACCOUNTS`, store keys, `API_BASE`, `GEN_RANGES`, `RULE_TARGETS`.
- Storage: `loadStore/saveStore`, `ensurePrintingFromDetail`, `addPrintingById`, `setOwned`, `adjustQty`, `removePrinting`.
- API: `getCardDetail`, `searchCardsByName`, `searchCardsByIllustrator`, `getSet`, `getSetIds`, `isKnownSetId`, `resolveSetToken`, `getSetMeta`, `findSetsByCardTotal`, `resolveNumberAcrossSets`.
- Grouping/render: `buildPokemonGroups`, `renderCollection`, `renderDetail`, `renderDetailAllCards`, `renderPokeRow`.
- Library: `runLibrarySearch`, `renderLibraryResults`, `renderLibraryCardRow`, `runSetBrowse`, `renderSetBrowseRow`, `runManualAdd`, `setLibraryMode`, `runLibraryAction`.
- Goals: `bindGoals`, `computeGoalProgress`, `renderGoals`.
- Scanner: `captureFrame`, `mapOverlayToVideo`, `cropRegionFromDataUrl`, `extractCardHints`, `handleScanResult`, `recognizeText`/`getOcrWorker`, `showLookupCandidate`, `renderCandidateList`, `rankScanCandidates`, visual match (`loadSetForMatching`, `computeSetHashes`, `matchCaptureToSetContext`, `renderScanMatches`, `artDescriptorFromImageData`, `artDescriptorsFromSource`).

## Files
- `index.html` — UI structure (login, shell, tabs, modals, scanner drawer)
- `styles.css` — Pokédex styling / responsive layout, including the mobile/PWA section at the end
- `app.js` — all logic
- `manifest.webmanifest` + `icons/` — PWA install metadata and home-screen icons
- `README.md` — public-facing description
- `HANDOFF.md` — this file
